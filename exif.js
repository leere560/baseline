/**
 * exif.js — 100% client-side, zero-dependency photo metadata extractor.
 * Reads original capture dates directly from JPEG, HEIC/HEIF/AVIF, PNG, and WebP
 * binary headers, falling back to filename date patterns and file.lastModified.
 * Also detects pose tags (front / side / back) from filenames.
 */

const EXIF_DATE_RE = /^(\d{4}):(\d{2}):(\d{2})[ T](\d{2}):(\d{2}):(\d{2})/;

function parseExifDateString(str) {
  if (!str) return null;
  const match = str.trim().match(EXIF_DATE_RE);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const hour = Number(match[4]);
  const minute = Number(match[5]);
  const second = Number(match[6]);
  if (year < 1990 || year > 2100 || month < 1 || month > 12 || day < 1 || day > 31) {
    return null;
  }
  const date = new Date(year, month - 1, day, hour, minute, second);
  return Number.isNaN(date.getTime()) ? null : date.getTime();
}

function readAscii(view, offset, length) {
  let out = '';
  const end = Math.min(view.byteLength, offset + length);
  for (let i = offset; i < end; i++) {
    const code = view.getUint8(i);
    if (code === 0) break;
    out += String.fromCharCode(code);
  }
  return out;
}

function readUintN(view, offset, size) {
  if (size === 0) return 0;
  if (offset + size > view.byteLength) return 0;
  if (size === 4) return view.getUint32(offset, false);
  if (size === 8) {
    const hi = view.getUint32(offset, false);
    const lo = view.getUint32(offset + 4, false);
    return hi * 4294967296 + lo;
  }
  if (size === 2) return view.getUint16(offset, false);
  if (size === 1) return view.getUint8(offset);
  return 0;
}

function readTiffTagString(view, tiffStart, entryOffset, count, le) {
  if (count <= 0 || count > 256) return null;
  let valueOffset;
  if (count <= 4) {
    valueOffset = entryOffset + 8;
  } else {
    if (entryOffset + 12 > view.byteLength) return null;
    valueOffset = tiffStart + view.getUint32(entryOffset + 8, le);
  }
  if (valueOffset < 0 || valueOffset + count > view.byteLength) return null;
  return readAscii(view, valueOffset, count);
}

function parseIfd(view, tiffStart, ifdOffset, le) {
  const start = tiffStart + ifdOffset;
  if (start < 0 || start + 2 > view.byteLength) return {};
  const numEntries = view.getUint16(start, le);
  if (numEntries > 500) return {};

  const tags = {};
  for (let i = 0; i < numEntries; i++) {
    const entryOffset = start + 2 + i * 12;
    if (entryOffset + 12 > view.byteLength) break;
    const tag = view.getUint16(entryOffset, le);
    const type = view.getUint16(entryOffset + 2, le);
    const count = view.getUint32(entryOffset + 4, le);

    if (tag === 0x8769 && (type === 4 || type === 13)) {
      tags.exifIfdOffset = view.getUint32(entryOffset + 8, le);
    } else if (tag === 0x9003 || tag === 0x9004 || tag === 0x0132) {
      if (type === 2) {
        const val = readTiffTagString(view, tiffStart, entryOffset, count, le);
        if (val) tags[tag] = val;
      }
    }
  }
  return tags;
}

function parseTiffDates(view, tiffStart) {
  if (tiffStart < 0 || tiffStart + 8 > view.byteLength) return null;
  const byteOrder = view.getUint16(tiffStart, false);
  let le;
  if (byteOrder === 0x4949) {
    le = true; // 'II' Intel
  } else if (byteOrder === 0x4d4d) {
    le = false; // 'MM' Motorola
  } else {
    return null;
  }

  const magic = view.getUint16(tiffStart + 2, le);
  if (magic !== 42) return null;

  const ifd0Offset = view.getUint32(tiffStart + 4, le);
  const ifd0 = parseIfd(view, tiffStart, ifd0Offset, le);

  let exifIfd = {};
  if (typeof ifd0.exifIfdOffset === 'number') {
    exifIfd = parseIfd(view, tiffStart, ifd0.exifIfdOffset, le);
  }

  const candidates = [
    exifIfd[0x9003], // DateTimeOriginal
    exifIfd[0x9004], // CreateDate / DateTimeDigitized
    ifd0[0x0132],    // ModifyDate
  ];

  for (const str of candidates) {
    const ts = parseExifDateString(str);
    if (ts !== null) return ts;
  }
  return null;
}

function parseJpegExif(view) {
  if (view.byteLength < 4 || view.getUint16(0, false) !== 0xffd8) return null;
  let offset = 2;
  while (offset + 4 <= view.byteLength) {
    if (view.getUint8(offset) !== 0xff) {
      offset++;
      continue;
    }
    const marker = view.getUint8(offset + 1);
    if (marker === 0xd9 || marker === 0xda) break; // EOI or SOS
    if (marker === 0x00 || (marker >= 0xd0 && marker <= 0xd8) || marker === 0x01) {
      offset += 2;
      continue;
    }
    const length = view.getUint16(offset + 2, false);
    if (length < 2) break;
    if (marker === 0xe1 && offset + 10 <= view.byteLength) {
      const header = readAscii(view, offset + 4, 6);
      if (header === 'Exif') {
        const ts = parseTiffDates(view, offset + 10);
        if (ts !== null) return ts;
      }
    }
    offset += 2 + length;
  }
  return null;
}

function parsePngExif(view) {
  if (view.byteLength < 12) return null;
  if (
    view.getUint32(0, false) !== 0x89504e47 ||
    view.getUint32(4, false) !== 0x0d0a1a0a
  ) {
    return null;
  }
  let offset = 8;
  while (offset + 12 <= view.byteLength) {
    const length = view.getUint32(offset, false);
    const type = readAscii(view, offset + 4, 4);
    const dataStart = offset + 8;
    if (type === 'eXIf' && dataStart + length <= view.byteLength) {
      const ts = parseTiffDates(view, dataStart);
      if (ts !== null) return ts;
    }
    if (type === 'IEND') break;
    offset = dataStart + length + 4;
  }
  return null;
}

function parseWebpExif(view) {
  if (view.byteLength < 16) return null;
  if (readAscii(view, 0, 4) !== 'RIFF' || readAscii(view, 8, 4) !== 'WEBP') {
    return null;
  }
  let offset = 12;
  while (offset + 8 <= view.byteLength) {
    const type = readAscii(view, offset, 4);
    const size = view.getUint32(offset + 4, true);
    const dataStart = offset + 8;
    if (type === 'EXIF' && dataStart + 8 <= view.byteLength) {
      let tiffStart = dataStart;
      if (readAscii(view, dataStart, 4) === 'Exif') {
        tiffStart = dataStart + 6;
      }
      const ts = parseTiffDates(view, tiffStart);
      if (ts !== null) return ts;
    }
    offset = dataStart + size + (size % 2);
  }
  return null;
}

function scanForRawExifTiff(view) {
  const limit = Math.min(view.byteLength - 16, 524288);
  for (let i = 0; i < limit; i++) {
    // Look for "Exif\0\0" followed by "II*\0" or "MM\0*"
    if (
      view.getUint8(i) === 0x45 &&
      view.getUint8(i + 1) === 0x78 &&
      view.getUint8(i + 2) === 0x69 &&
      view.getUint8(i + 3) === 0x66 &&
      view.getUint8(i + 4) === 0x00 &&
      view.getUint8(i + 5) === 0x00
    ) {
      const ts = parseTiffDates(view, i + 6);
      if (ts !== null) return ts;
    }
  }
  return null;
}

function parseIsoBmffMetaForExifLocation(metaView, startOffset, endOffset) {
  let exifItemId = null;
  let ilocBox = null;

  let pos = startOffset;
  while (pos + 8 <= endOffset) {
    let size = metaView.getUint32(pos, false);
    const type = readAscii(metaView, pos + 4, 4);
    let headerSize = 8;
    if (size === 1 && pos + 16 <= endOffset) {
      size = readUintN(metaView, pos + 8, 8);
      headerSize = 16;
    } else if (size === 0) {
      size = endOffset - pos;
    }
    if (size < headerSize || pos + size > endOffset) break;

    if (type === 'iinf') {
      const version = metaView.getUint8(pos + headerSize);
      const countOffset = pos + headerSize + 4;
      const entryCount =
        version === 0
          ? metaView.getUint16(countOffset, false)
          : metaView.getUint32(countOffset, false);
      let infePos = countOffset + (version === 0 ? 2 : 4);
      const iinfEnd = pos + size;
      for (let i = 0; i < entryCount && infePos + 8 <= iinfEnd; i++) {
        const infeSize = metaView.getUint32(infePos, false);
        const infeType = readAscii(metaView, infePos + 4, 4);
        if (infeSize < 12 || infePos + infeSize > iinfEnd) break;
        if (infeType === 'infe') {
          const infeVer = metaView.getUint8(infePos + 8);
          if (infeVer === 2 && infePos + 20 <= iinfEnd) {
            const itemId = metaView.getUint16(infePos + 12, false);
            const itemType = readAscii(metaView, infePos + 16, 4);
            if (itemType === 'Exif') exifItemId = itemId;
          } else if (infeVer === 3 && infePos + 22 <= iinfEnd) {
            const itemId = metaView.getUint32(infePos + 12, false);
            const itemType = readAscii(metaView, infePos + 18, 4);
            if (itemType === 'Exif') exifItemId = itemId;
          }
        }
        infePos += infeSize;
      }
    } else if (type === 'iloc') {
      ilocBox = { start: pos + headerSize, end: pos + size };
    }

    pos += size;
  }

  if (exifItemId === null || !ilocBox) return null;

  let p = ilocBox.start;
  if (p + 8 > ilocBox.end) return null;
  const version = metaView.getUint8(p);
  p += 4; // version + flags

  const b0 = metaView.getUint8(p++);
  const b1 = metaView.getUint8(p++);
  const offsetSize = (b0 >> 4) & 0x0f;
  const lengthSize = b0 & 0x0f;
  const baseOffsetSize = (b1 >> 4) & 0x0f;
  const indexSize = version === 1 || version === 2 ? b1 & 0x0f : 0;

  let itemCount;
  if (version < 2) {
    itemCount = metaView.getUint16(p, false);
    p += 2;
  } else if (version === 2) {
    itemCount = metaView.getUint32(p, false);
    p += 4;
  } else {
    return null;
  }

  for (let i = 0; i < itemCount && p < ilocBox.end; i++) {
    let itemId;
    if (version < 2) {
      itemId = metaView.getUint16(p, false);
      p += 2;
    } else {
      itemId = metaView.getUint32(p, false);
      p += 4;
    }

    let constructionMethod = 0;
    if (version === 1 || version === 2) {
      const cm = metaView.getUint16(p, false);
      constructionMethod = cm & 0x0f;
      p += 2;
    }

    p += 2; // dataReferenceIndex
    const baseOffset = readUintN(metaView, p, baseOffsetSize);
    p += baseOffsetSize;

    const extentCount = metaView.getUint16(p, false);
    p += 2;

    for (let e = 0; e < extentCount && p < ilocBox.end; e++) {
      if ((version === 1 || version === 2) && indexSize > 0) {
        p += indexSize;
      }
      const extentOffset = readUintN(metaView, p, offsetSize);
      p += offsetSize;
      const extentLength = readUintN(metaView, p, lengthSize);
      p += lengthSize;

      if (itemId === exifItemId && constructionMethod === 0 && extentLength > 10) {
        return {
          offset: baseOffset + extentOffset,
          length: extentLength,
        };
      }
    }
  }

  return null;
}

async function parseHeicExif(file) {
  let pos = 0;
  const fileSize = file.size;
  let boxIterations = 0;

  while (pos + 8 <= fileSize && boxIterations < 64) {
    boxIterations++;
    const hdrBuf = await file.slice(pos, Math.min(pos + 16, fileSize)).arrayBuffer();
    const hdrView = new DataView(hdrBuf);
    let size = hdrView.getUint32(0, false);
    const type = readAscii(hdrView, 4, 4);
    let headerSize = 8;

    if (size === 1 && hdrBuf.byteLength >= 16) {
      size = readUintN(hdrView, 8, 8);
      headerSize = 16;
    } else if (size === 0) {
      size = fileSize - pos;
    }
    if (size < headerSize) break;

    if (type === 'meta') {
      const metaLen = Math.min(size, 2 * 1024 * 1024);
      const metaBuf = await file.slice(pos, pos + metaLen).arrayBuffer();
      const metaView = new DataView(metaBuf);
      // meta is a FullBox: skip headerSize + 4 bytes (version + flags)
      const loc = parseIsoBmffMetaForExifLocation(metaView, headerSize + 4, metaView.byteLength);
      if (loc && loc.offset >= 0 && loc.offset < fileSize) {
        const readLen = Math.min(loc.length, 131072, fileSize - loc.offset);
        const exifBuf = await file.slice(loc.offset, loc.offset + readLen).arrayBuffer();
        const exifView = new DataView(exifBuf);
        if (exifView.byteLength > 12) {
          const tiffRelOffset = exifView.getUint32(0, false);
          const tiffStart = 4 + tiffRelOffset;
          const ts = parseTiffDates(exifView, tiffStart);
          if (ts !== null) return ts;
        }
      }
      break;
    }

    pos += size;
  }
  return null;
}

export async function extractExifTimestamp(file) {
  try {
    const headLen = Math.min(file.size, 262144);
    const headBuf = await file.slice(0, headLen).arrayBuffer();
    const view = new DataView(headBuf);

    if (view.byteLength < 12) return null;

    // JPEG
    if (view.getUint16(0, false) === 0xffd8) {
      return parseJpegExif(view);
    }

    // ISO BMFF (HEIC / HEIF / AVIF)
    if (readAscii(view, 4, 4) === 'ftyp') {
      const ts = await parseHeicExif(file);
      if (ts !== null) return ts;
      return scanForRawExifTiff(view);
    }

    // PNG
    if (view.getUint32(0, false) === 0x89504e47) {
      return parsePngExif(view);
    }

    // WebP
    if (readAscii(view, 0, 4) === 'RIFF' && readAscii(view, 8, 4) === 'WEBP') {
      return parseWebpExif(view);
    }

    return scanForRawExifTiff(view);
  } catch {
    return null;
  }
}

const MONTHS = {
  jan: 0, january: 0,
  feb: 1, february: 1,
  mar: 2, march: 2,
  apr: 3, april: 3,
  may: 4,
  jun: 5, june: 5,
  jul: 6, july: 6,
  aug: 7, august: 7,
  sep: 8, sept: 8, september: 8,
  oct: 9, october: 9,
  nov: 10, november: 10,
  dec: 11, december: 11,
};

export function parseFilenameDate(filename) {
  if (!filename) return null;
  const stem = filename.replace(/\.[^.]+$/, '');

  // YYYY-MM-DD (optional HH-MM-SS)
  let m = stem.match(
    /(?:^|[^0-9])(20\d{2}|199\d)[-_. ](0[1-9]|1[0-2])[-_. ](0[1-9]|[12]\d|3[01])(?:[T _-]([01]\d|2[0-3])[-_:.]?([0-5]\d)(?:[-_:.]?([0-5]\d))?)?(?:$|[^0-9])/
  );
  if (m) {
    const d = new Date(
      Number(m[1]),
      Number(m[2]) - 1,
      Number(m[3]),
      m[4] ? Number(m[4]) : 12,
      m[5] ? Number(m[5]) : 0,
      m[6] ? Number(m[6]) : 0
    );
    if (!Number.isNaN(d.getTime())) return d.getTime();
  }

  // Compact YYYYMMDD (e.g. IMG_20260315_083012)
  m = stem.match(
    /(?:^|[^0-9])(20\d{2}|199\d)(0[1-9]|1[0-2])(0[1-9]|[12]\d|3[01])(?:[_-]([01]\d|2[0-3])([0-5]\d)([0-5]\d)?)?(?:$|[^0-9])/
  );
  if (m) {
    const d = new Date(
      Number(m[1]),
      Number(m[2]) - 1,
      Number(m[3]),
      m[4] ? Number(m[4]) : 12,
      m[5] ? Number(m[5]) : 0,
      m[6] ? Number(m[6]) : 0
    );
    if (!Number.isNaN(d.getTime())) return d.getTime();
  }

  // MM-DD-YYYY
  m = stem.match(/(?:^|[^0-9])(0?[1-9]|1[0-2])[-_. ](0?[1-9]|[12]\d|3[01])[-_. ](20\d{2})(?:$|[^0-9])/);
  if (m) {
    const d = new Date(Number(m[3]), Number(m[1]) - 1, Number(m[2]), 12, 0, 0);
    if (!Number.isNaN(d.getTime())) return d.getTime();
  }

  // Named month: Jan 15 2026 or 15 Jan 2026
  m = stem.match(/\b([A-Za-z]{3,9})[-_., ]+(\d{1,2})(?:st|nd|rd|th)?[-_., ]+(20\d{2})\b/i);
  if (m && m[1].toLowerCase() in MONTHS) {
    const d = new Date(Number(m[3]), MONTHS[m[1].toLowerCase()], Number(m[2]), 12, 0, 0);
    if (!Number.isNaN(d.getTime())) return d.getTime();
  }

  m = stem.match(/\b(\d{1,2})(?:st|nd|rd|th)?[-_., ]+([A-Za-z]{3,9})[-_., ]+(20\d{2})\b/i);
  if (m && m[2].toLowerCase() in MONTHS) {
    const d = new Date(Number(m[3]), MONTHS[m[2].toLowerCase()], Number(m[1]), 12, 0, 0);
    if (!Number.isNaN(d.getTime())) return d.getTime();
  }

  return null;
}

export function detectPoseFromFilename(filename) {
  if (!filename) return 'other';
  const lower = filename.toLowerCase();
  if (/(^|[^a-z])(front|anterior)([^a-z]|$)/.test(lower)) return 'front';
  if (/(^|[^a-z])(side|profile|left|right|lateral)([^a-z]|$)/.test(lower)) return 'side';
  if (/(^|[^a-z])(back|rear|posterior)([^a-z]|$)/.test(lower)) return 'back';
  return 'other';
}

export async function extractPhotoMetadata(file) {
  const exifTs = await extractExifTimestamp(file);
  if (exifTs !== null) {
    return {
      takenAt: exifTs,
      dateSource: 'exif',
      pose: detectPoseFromFilename(file.name),
      fingerprint: `${file.name}|${file.size}|${file.lastModified || 0}`,
    };
  }

  const filenameTs = parseFilenameDate(file.name);
  if (filenameTs !== null) {
    return {
      takenAt: filenameTs,
      dateSource: 'filename',
      pose: detectPoseFromFilename(file.name),
      fingerprint: `${file.name}|${file.size}|${file.lastModified || 0}`,
    };
  }

  return {
    takenAt: file.lastModified || Date.now(),
    dateSource: 'file',
    pose: detectPoseFromFilename(file.name),
    fingerprint: `${file.name}|${file.size}|${file.lastModified || 0}`,
  };
}
