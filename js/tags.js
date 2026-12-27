// Dependency-free browser/Node ES module for reading audio metadata tags.

const MAX_READ = 12 * 1024 * 1024;
const MAX_PIC = 8 * 1024 * 1024;

const UTF8 = new TextDecoder('utf-8');
const UTF8_FATAL = new TextDecoder('utf-8', { fatal: true });
const UTF16LE = new TextDecoder('utf-16le');
const UTF16BE = new TextDecoder('utf-16be');
const WIN1254 = (() => {
  try { return new TextDecoder('windows-1254'); } catch { return new TextDecoder('latin1'); }
})();

const NOISE_RE = /\s*[(\[]\s*(?:official(?:\s+(?:music\s+|lyric\s+|hd\s+)?(?:video|audio|mv|visualizer))?|music\s+video|lyric(?:s|\s+video)?|resmi\s+(?:klip|video|ses)|klip|audio|hd|hq|4k|full\s+hd|\d{3,4}p|\d{2,4}\s*kbps|(?:remaster(?:ed)?(?:\s+\d{4})?|\d{4}\s+remaster(?:ed)?))\s*[)\]]/gi;

const u32be = (b, o) => ((b[o] << 24) | (b[o + 1] << 16) | (b[o + 2] << 8) | b[o + 3]) >>> 0;
const u32le = (b, o) => (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)) >>> 0;
const syncsafe = (b, o) => ((b[o] & 0x7F) << 21) | ((b[o + 1] & 0x7F) << 14) | ((b[o + 2] & 0x7F) << 7) | (b[o + 3] & 0x7F);

function ascii(b, o, len) {
  let s = '';
  for (let i = 0; i < len && o + i < b.length; i++) s += String.fromCharCode(b[o + i]);
  return s;
}

async function readSlice(file, start, len) {
  if (!file || !(start >= 0) || !(len > 0) || start >= file.size) return new Uint8Array(0);
  const end = Math.min(file.size, start + Math.min(len, MAX_READ));
  return new Uint8Array(await file.slice(start, end).arrayBuffer());
}

// Turkish tags often store Windows-1254 while claiming Latin-1; prefer UTF-8 only if valid multi-byte.
function decodeLegacy(bytes) {
  if (bytes.some(b => b >= 0x80)) {
    try { return UTF8_FATAL.decode(bytes); } catch { /* fall through to Windows-1254 */ }
  }
  return WIN1254.decode(bytes);
}

function sniffImageMime(bytes, hint) {
  if (bytes.length >= 3 && bytes[0] === 0xFF && bytes[1] === 0xD8 && bytes[2] === 0xFF) return 'image/jpeg';
  if (bytes.length >= 4 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4E && bytes[3] === 0x47) return 'image/png';
  if (bytes.length >= 4 && bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x38) return 'image/gif';
  if (bytes.length >= 12 && ascii(bytes, 0, 4) === 'RIFF' && ascii(bytes, 8, 4) === 'WEBP') return 'image/webp';
  if (hint) {
    const h = hint.toLowerCase().trim();
    if (h === 'jpg' || h === 'jpeg' || h === 'image/jpg') return 'image/jpeg';
    if (h === 'png') return 'image/png';
    if (h.startsWith('image/')) return h;
  }
  return 'application/octet-stream';
}

function deunsync(buf) {
  let found = false;
  for (let i = 0; i + 1 < buf.length; i++) {
    if (buf[i] === 0xFF && buf[i + 1] === 0x00) { found = true; break; }
  }
  if (!found) return buf;
  const out = new Uint8Array(buf.length);
  let j = 0;
  for (let i = 0; i < buf.length; i++) {
    out[j++] = buf[i];
    if (buf[i] === 0xFF && i + 1 < buf.length && buf[i + 1] === 0x00) i++;
  }
  return out.subarray(0, j);
}

function isFrameId(b, o, len) {
  if (o + len > b.length) return false;
  for (let i = 0; i < len; i++) {
    const c = b[o + i];
    if (!((c >= 65 && c <= 90) || (c >= 48 && c <= 57))) return false;
  }
  return true;
}

function isValidNextFrame(b, next) {
  return next === b.length || (next < b.length && b[next] === 0) || isFrameId(b, next, 4);
}

function findTerm(b, o, enc) {
  if (enc === 1 || enc === 2) {
    for (let i = o; i + 1 < b.length; i += 2) {
      if (b[i] === 0 && b[i + 1] === 0) return i;
    }
    return -1;
  }
  return b.indexOf(0, o);
}

function decodeId3Text(body) {
  if (body.length < 2) return [];
  const enc = body[0];
  const raw = body.subarray(1);
  const parts = [];
  if (enc === 1 || enc === 2) {
    let endian = enc === 2 ? 'be' : 'le';
    let start = 0;
    for (let i = 0; i <= raw.length; i += 2) {
      const atEnd = i + 1 >= raw.length;
      if (atEnd || (raw[i] === 0 && raw[i + 1] === 0)) {
        const chunk = raw.subarray(start, atEnd ? (raw.length & ~1) : i);
        if (chunk.length >= 2) {
          let view = chunk;
          if (enc === 1) {
            if (chunk[0] === 0xFF && chunk[1] === 0xFE) { endian = 'le'; view = chunk.subarray(2); }
            else if (chunk[0] === 0xFE && chunk[1] === 0xFF) { endian = 'be'; view = chunk.subarray(2); }
          }
          const s = (endian === 'be' ? UTF16BE : UTF16LE).decode(view).replace(/\0/g, '').trim();
          if (s) parts.push(s);
        }
        start = i + 2;
      }
    }
  } else {
    let start = 0;
    for (let i = 0; i <= raw.length; i++) {
      if (i === raw.length || raw[i] === 0) {
        if (i > start) {
          const chunk = raw.subarray(start, i);
          const s = (enc === 3 ? UTF8.decode(chunk) : decodeLegacy(chunk)).trim();
          if (s) parts.push(s);
        }
        start = i + 1;
      }
    }
  }
  return parts;
}

function id3HeaderSize(head) {
  const ver = head[3];
  if (ver < 2 || ver > 4 || head[4] === 0xFF) return -1;
  if ((head[6] | head[7] | head[8] | head[9]) >= 0x80) return -1;
  return syncsafe(head, 6);
}

async function parseId3v2(file, head, tagSize, res) {
  const ver = head[3];
  const flags = head[5];
  if (ver === 2 && (flags & 0x40)) return; // ID3v2.2 compression is unsupported
  let data = await readSlice(file, 10, tagSize);
  if (ver < 4 && (flags & 0x80)) data = deunsync(data);

  let pos = 0;
  if (ver === 3 && (flags & 0x40)) {
    if (data.length < 4) return;
    pos = 4 + u32be(data, 0);
  } else if (ver === 4 && (flags & 0x40)) {
    if (data.length < 4) return;
    const ext = syncsafe(data, 0);
    if (ext < 6) return;
    pos = ext;
  }

  const idLen = ver === 2 ? 3 : 4;
  const hdrLen = ver === 2 ? 6 : 10;
  const pic = { blob: null, isFront: false };

  while (pos + hdrLen <= data.length) {
    if (data[pos] === 0 || !isFrameId(data, pos, idLen)) break;
    const id = ascii(data, pos, idLen);
    let size;
    if (ver === 2) {
      size = (data[pos + 3] << 16) | (data[pos + 4] << 8) | data[pos + 5];
    } else if (ver === 3) {
      size = u32be(data, pos + 4);
    } else {
      const plain = u32be(data, pos + 4);
      const isSS = (data[pos + 4] | data[pos + 5] | data[pos + 6] | data[pos + 7]) < 0x80;
      const ss = syncsafe(data, pos + 4);
      size = isSS ? ss : plain;
      // Some ID3v2.4 writers emit non-syncsafe frame sizes; detect via next frame ID.
      if (isSS && ss !== plain && !isValidNextFrame(data, pos + 10 + ss) && isValidNextFrame(data, pos + 10 + plain)) {
        size = plain;
      }
    }
    const next = pos + hdrLen + size;
    if (size <= 0 || next > data.length) break;

    const f2 = ver === 2 ? 0 : data[pos + 9];
    let start = pos + hdrLen;
    pos = next;
    if (ver === 3) {
      if (f2 & 0xC0) continue;
      if (f2 & 0x20) start += 1;
    } else if (ver === 4) {
      if (f2 & 0x0C) continue;
      if (f2 & 0x40) start += 1;
      if (f2 & 0x01) start += 4;
    }
    if (start >= next) continue;

    let body = data.subarray(start, next);
    if (ver === 4 && ((flags & 0x80) || (f2 & 0x02))) body = deunsync(body);

    if (id === 'TIT2' || id === 'TT2') {
      const parts = decodeId3Text(body);
      if (parts.length && !res.title) res.title = parts[0];
    } else if (id === 'TPE1' || id === 'TP1') {
      const parts = decodeId3Text(body);
      if (parts.length && !res.artist) res.artist = parts.join(', ');
    } else if (id === 'TALB' || id === 'TAL') {
      const parts = decodeId3Text(body);
      if (parts.length && !res.album) res.album = parts[0];
    } else if ((id === 'APIC' || id === 'PIC') && !pic.isFront && body.length >= 5) {
      const enc = body[0];
      let mime = '', picType = 0, descStart = 0;
      if (id === 'PIC') {
        mime = ascii(body, 1, 3);
        picType = body[4];
        descStart = 5;
      } else {
        const mimeEnd = body.indexOf(0, 1);
        if (mimeEnd < 0 || mimeEnd + 2 > body.length) continue;
        mime = ascii(body, 1, mimeEnd - 1);
        if (mime === '-->') continue;
        picType = body[mimeEnd + 1];
        descStart = mimeEnd + 2;
      }
      const descEnd = findTerm(body, descStart, enc);
      if (descEnd < 0) continue;
      const imgStart = descEnd + (enc === 1 || enc === 2 ? 2 : 1);
      if (imgStart >= body.length) continue;
      const img = body.subarray(imgStart);
      if (img.length <= MAX_PIC && (picType === 3 || !pic.blob)) {
        pic.blob = new Blob([img], { type: sniffImageMime(img, mime) });
        if (picType === 3) pic.isFront = true;
      }
    }
  }
  if (pic.blob) res.picture = pic.blob;
}

async function parseId3v1(file, res) {
  if (file.size < 128) return;
  const buf = await readSlice(file, file.size - 128, 128);
  if (buf.length < 128 || ascii(buf, 0, 3) !== 'TAG') return;
  const field = (a, b) => {
    let slice = buf.subarray(a, b);
    const nul = slice.indexOf(0);
    if (nul !== -1) slice = slice.subarray(0, nul);
    return decodeLegacy(slice).trim() || null;
  };
  if (!res.title) res.title = field(3, 33);
  if (!res.artist) res.artist = field(33, 63);
  if (!res.album) res.album = field(63, 93);
}

async function nextAtom(file, off, end) {
  if (off + 8 > end) return null;
  const hdr = await readSlice(file, off, Math.min(16, end - off));
  if (hdr.length < 8) return null;
  let size = u32be(hdr, 0), hdrSize = 8;
  const type = ascii(hdr, 4, 4);
  if (size === 1) {
    if (hdr.length < 16) return null;
    size = u32be(hdr, 8) * 4294967296 + u32be(hdr, 12);
    hdrSize = 16;
  } else if (size === 0) {
    size = end - off;
  }
  if (!(size >= hdrSize) || off + size > end) return null;
  return { type, start: off + hdrSize, end: off + size };
}

async function findAtom(file, start, end, target) {
  let off = start;
  for (let n = 0; n < 4096; n++) {
    const atom = await nextAtom(file, off, end);
    if (!atom) return null;
    if (atom.type === target) return atom;
    off = atom.end;
  }
  return null;
}

async function parseMp4(file, res) {
  const moov = await findAtom(file, 0, file.size, 'moov');
  const udta = moov && await findAtom(file, moov.start, moov.end, 'udta');
  const meta = udta && await findAtom(file, udta.start, udta.end, 'meta');
  if (!meta) return;
  // Standard meta has 4 version/flags bytes before children; tolerate their absence.
  const ilst = (await findAtom(file, meta.start + 4, meta.end, 'ilst')) || (await findAtom(file, meta.start, meta.end, 'ilst'));
  if (!ilst) return;

  let aArt = null, off = ilst.start;
  for (let n = 0; n < 1024; n++) {
    const atom = await nextAtom(file, off, ilst.end);
    if (!atom) break;
    off = atom.end;
    const { type } = atom;
    if (type !== '\xA9nam' && type !== '\xA9ART' && type !== 'aART' && type !== '\xA9alb' && type !== 'covr') continue;
    const dataAtom = await findAtom(file, atom.start, atom.end, 'data');
    if (!dataAtom || dataAtom.end - dataAtom.start <= 8 || dataAtom.end - dataAtom.start > MAX_READ) continue;
    const data = await readSlice(file, dataAtom.start, dataAtom.end - dataAtom.start);
    if (data.length <= 8) continue;
    const dType = u32be(data, 0) & 0xFFFFFF;
    const val = data.subarray(8);
    if (type === 'covr') {
      if (!res.picture && val.length > 0 && val.length <= MAX_PIC) {
        const hint = dType === 13 ? 'image/jpeg' : dType === 14 ? 'image/png' : '';
        res.picture = new Blob([val], { type: sniffImageMime(val, hint) });
      }
    } else {
      const text = (dType === 2 ? UTF16BE.decode(val) : UTF8.decode(val)).trim();
      if (!text) continue;
      if (type === '\xA9nam' && !res.title) res.title = text;
      else if (type === '\xA9ART' && !res.artist) res.artist = text;
      else if (type === 'aART' && !aArt) aArt = text;
      else if (type === '\xA9alb' && !res.album) res.album = text;
    }
  }
  if (!res.artist && aArt) res.artist = aArt;
}

function parseFlacPicture(buf, pic) {
  if (pic.isFront || buf.length < 32) return;
  const picType = u32be(buf, 0);
  const mimeLen = u32be(buf, 4);
  let off = 8;
  if (off + mimeLen + 4 > buf.length) return;
  const mime = ascii(buf, off, mimeLen);
  off += mimeLen;
  const descLen = u32be(buf, off);
  off += 4;
  if (off + descLen + 20 > buf.length) return;
  off += descLen + 16;
  const dataLen = u32be(buf, off);
  off += 4;
  if (dataLen === 0 || dataLen > MAX_PIC || off + dataLen > buf.length) return;
  if (picType === 3 || !pic.blob) {
    const img = buf.subarray(off, off + dataLen);
    pic.blob = new Blob([img], { type: sniffImageMime(img, mime) });
    if (picType === 3) pic.isFront = true;
  }
}

function parseVorbisComment(buf, res, pic) {
  if (buf.length < 8) return;
  const vendorLen = u32le(buf, 0);
  let off = 4 + vendorLen;
  if (off + 4 > buf.length) return;
  const count = u32le(buf, off);
  off += 4;
  const artists = [];
  for (let i = 0; i < count && off + 4 <= buf.length; i++) {
    const len = u32le(buf, off);
    off += 4;
    if (len > buf.length - off) break;
    const entry = UTF8.decode(buf.subarray(off, off + len));
    off += len;
    const eq = entry.indexOf('=');
    if (eq <= 0) continue;
    const key = entry.slice(0, eq).toUpperCase();
    const val = entry.slice(eq + 1).trim();
    if (!val) continue;
    if (key === 'TITLE' && !res.title) res.title = val;
    else if (key === 'ARTIST') artists.push(val);
    else if (key === 'ALBUM' && !res.album) res.album = val;
    else if (key === 'METADATA_BLOCK_PICTURE' && !pic.isFront) {
      try {
        const clean = val.replace(/\s+/g, '');
        if (clean.length > Math.ceil(MAX_PIC * 4 / 3) + 1024) continue;
        const bin = atob(clean);
        const bytes = new Uint8Array(bin.length);
        for (let j = 0; j < bin.length; j++) bytes[j] = bin.charCodeAt(j);
        parseFlacPicture(bytes, pic);
      } catch { /* ignore invalid base64 */ }
    }
  }
  if (!res.artist && artists.length) res.artist = artists.join(', ');
}

async function parseFlac(file, start, res) {
  let pos = start;
  const pic = { blob: null, isFront: false };
  for (let n = 0; n < 1024 && pos + 4 <= file.size; n++) {
    const hdr = await readSlice(file, pos, 4);
    if (hdr.length < 4) break;
    const isLast = (hdr[0] & 0x80) !== 0;
    const type = hdr[0] & 0x7F;
    const len = (hdr[1] << 16) | (hdr[2] << 8) | hdr[3];
    pos += 4;
    if (pos + len > file.size) break;
    if (type === 4 && len <= MAX_READ) {
      parseVorbisComment(await readSlice(file, pos, len), res, pic);
    } else if (type === 6 && len <= MAX_READ) {
      parseFlacPicture(await readSlice(file, pos, len), pic);
    }
    pos += len;
    if (isLast) break;
  }
  if (pic.blob) res.picture = pic.blob;
}

async function parseOgg(file, res) {
  let pos = 0, totalRead = 0, packetIdx = 0, packetLen = 0, serial = null;
  const chunks = [];
  for (let p = 0; p < 4096 && pos + 27 <= file.size && totalRead < MAX_READ; p++) {
    const hdr = await readSlice(file, pos, 27);
    if (hdr.length < 27 || ascii(hdr, 0, 4) !== 'OggS') break;
    const pageSerial = u32le(hdr, 14);
    if (serial === null) serial = pageSerial;
    const numSegs = hdr[26];
    const segs = await readSlice(file, pos + 27, numSegs);
    if (segs.length < numSegs) break;
    let bodySize = 0;
    for (let i = 0; i < numSegs; i++) bodySize += segs[i];
    const bodyStart = pos + 27 + numSegs;
    if (bodyStart + bodySize > file.size) break;
    pos = bodyStart + bodySize;
    if (pageSerial !== serial) continue;

    let segOff = 0, pageBody = null;
    for (let i = 0; i < numSegs; i++) {
      const s = segs[i];
      if (packetIdx === 1) {
        if (!pageBody) {
          if (totalRead + bodySize > MAX_READ) return;
          pageBody = await readSlice(file, bodyStart, bodySize);
          totalRead += pageBody.length;
        }
        chunks.push(pageBody.subarray(segOff, segOff + s));
        packetLen += s;
        if (packetLen > MAX_READ) return;
      }
      segOff += s;
      if (s < 255) {
        packetIdx++;
        if (packetIdx > 1) break;
      }
    }
    if (packetIdx > 1) break;
  }
  if (packetIdx <= 1 || packetLen < 8) return;
  const packet = new Uint8Array(packetLen);
  let off = 0;
  for (const c of chunks) { packet.set(c, off); off += c.length; }

  let commentOff = -1;
  if (packet[0] === 3 && ascii(packet, 1, 6) === 'vorbis') commentOff = 7;
  else if (ascii(packet, 0, 8) === 'OpusTags') commentOff = 8;
  if (commentOff < 0) return;

  const pic = { blob: null, isFront: false };
  parseVorbisComment(packet.subarray(commentOff), res, pic);
  if (pic.blob) res.picture = pic.blob;
}

export async function readTags(file) {
  const res = { title: null, artist: null, album: null, picture: null };
  if (!file || !(file.size > 0)) return res;
  try {
    const head = await readSlice(file, 0, 10);
    if (head.length < 4) return res;
    const magic = ascii(head, 0, 4);

    if (magic.startsWith('ID3') && head.length === 10) {
      const tagSize = id3HeaderSize(head);
      if (tagSize >= 0) {
        const id3End = 10 + tagSize + ((head[3] === 4 && (head[5] & 0x10)) ? 10 : 0);
        if (id3End + 4 <= file.size && ascii(await readSlice(file, id3End, 4), 0, 4) === 'fLaC') {
          await parseFlac(file, id3End + 4, res);
          return res;
        }
        await parseId3v2(file, head, tagSize, res);
      }
      if (!res.title) await parseId3v1(file, res);
      return res;
    }
    if (magic === 'fLaC') { await parseFlac(file, 4, res); return res; }
    if (magic === 'OggS') { await parseOgg(file, res); return res; }
    if (head.length >= 8 && ascii(head, 4, 4) === 'ftyp') { await parseMp4(file, res); return res; }
    await parseId3v1(file, res);
  } catch { /* never throw; return partial results */ }
  return res;
}

export function titleFromName(name) {
  if (typeof name !== 'string') return { title: '', artist: null };
  let s = name.replace(/\.[a-z0-9]{1,5}$/i, '');
  s = s.replace(/_/g, ' ').replace(/\s+/g, ' ').trim();
  s = s.replace(/^\d{1,3}(?:[.)]\s+|\s*[-–—]\s+)(?=\S)/, '');
  s = s.replace(NOISE_RE, '').replace(/\s+/g, ' ').trim();
  const m = s.match(/^(.*?)\s+[-–—]\s+(.+)$/);
  if (m && m[1].trim() && m[2].trim()) {
    return { artist: m[1].trim(), title: m[2].trim() };
  }
  return { artist: null, title: s };
}
