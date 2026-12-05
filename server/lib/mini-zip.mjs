import zlib from 'node:zlib';

const LOCAL_FILE_HEADER_SIG = 0x04034b50;
const CENTRAL_DIR_HEADER_SIG = 0x02014b50;
const END_OF_CENTRAL_DIR_SIG = 0x06054b50;

const VERSION_MADE_BY_UNIX = (3 << 8) | 20; // Unix (3), ZIP 2.0 (20)
const VERSION_NEEDED = 20; // ZIP 2.0 (DEFLATE + folders)
const UTF8_GENERAL_FLAG = 0x0800;
const METHOD_STORE = 0;
const METHOD_DEFLATE = 8;
const UNIX_FILE_ATTRS = (0o100644 << 16) >>> 0;

// Standard IEEE 802.3 CRC-32 lookup table (reflected polynomial 0xEDB88320)
const CRC32_TABLE = new Uint32Array(256);
for (let i = 0; i < 256; i++) {
  let c = i;
  for (let j = 0; j < 8; j++) {
    c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  }
  CRC32_TABLE[i] = c >>> 0;
}

function toBuffer(data) {
  if (Buffer.isBuffer(data)) return data;
  if (data instanceof Uint8Array) {
    return Buffer.from(data.buffer, data.byteOffset, data.byteLength);
  }
  return Buffer.from(String(data ?? ''), 'utf8');
}

export function crc32(input) {
  const buf = toBuffer(input);
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    crc = CRC32_TABLE[(crc ^ buf[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function toDosDateTime(mtime) {
  const d = mtime instanceof Date && Number.isFinite(mtime.getTime()) ? mtime : new Date();
  const year = Math.min(2107, Math.max(1980, d.getFullYear()));
  const month = d.getMonth() + 1;
  const day = d.getDate();
  const hours = d.getHours();
  const minutes = d.getMinutes();
  const seconds = Math.floor(d.getSeconds() / 2);
  const dosTime = ((hours & 0x1f) << 11) | ((minutes & 0x3f) << 5) | (seconds & 0x1f);
  const dosDate = (((year - 1980) & 0x7f) << 9) | ((month & 0x0f) << 5) | (day & 0x1f);
  return { dosTime, dosDate };
}

function normalizeZipEntryName(rawName, fallback = 'file') {
  const cleaned = String(rawName ?? '')
    .replace(/[\x00-\x1f\x7f]/g, '')
    .replace(/\\/g, '/')
    .replace(/^[a-zA-Z]:/, '')
    .replace(/^\/+/, '');

  const rawSegments = cleaned.split('/');
  const safeSegments = [];
  for (const seg of rawSegments) {
    const trimmed = seg.trim().replace(/[<>:"|?*]/g, '_');
    if (!trimmed || trimmed === '.' || trimmed === '..') continue;
    safeSegments.push(trimmed);
  }

  return safeSegments.length > 0 ? safeSegments.join('/') : fallback;
}

function deduplicateEntryName(normalizedName, usedLowerSet) {
  const lower = normalizedName.toLowerCase();
  if (!usedLowerSet.has(lower)) {
    usedLowerSet.add(lower);
    return normalizedName;
  }

  const slashIdx = normalizedName.lastIndexOf('/');
  const dirPrefix = slashIdx >= 0 ? normalizedName.slice(0, slashIdx + 1) : '';
  const baseName = slashIdx >= 0 ? normalizedName.slice(slashIdx + 1) : normalizedName;
  const dotIdx = baseName.lastIndexOf('.');
  const hasExt = dotIdx > 0 && dotIdx < baseName.length - 1;
  const stem = hasExt ? baseName.slice(0, dotIdx) : baseName;
  const ext = hasExt ? baseName.slice(dotIdx) : '';

  let counter = 2;
  while (true) {
    const candidate = `${dirPrefix}${stem}-${counter}${ext}`;
    const candidateLower = candidate.toLowerCase();
    if (!usedLowerSet.has(candidateLower)) {
      usedLowerSet.add(candidateLower);
      return candidate;
    }
    counter += 1;
  }
}

/**
 * Builds a standards-compliant ZIP archive Buffer with UTF-8 filenames (flag 0x0800),
 * IEEE 802.3 CRC-32 checksums, and automatic DEFLATE/STORE selection.
 *
 * @param {Array<{ name: string, data: Buffer | Uint8Array | string, mtime?: Date }>} entries
 * @returns {Buffer}
 */
export function buildZipBuffer(entries = []) {
  const list = Array.isArray(entries) ? entries : [];
  if (list.length > 0xffff) {
    throw new RangeError('ZIP archive supports at most 65535 entries');
  }

  const localParts = [];
  const centralParts = [];
  const usedNames = new Set();
  let localOffset = 0;

  for (let i = 0; i < list.length; i++) {
    const item = list[i] || {};
    const normalized = normalizeZipEntryName(item.name, `file-${i + 1}`);
    const uniqueName = deduplicateEntryName(normalized, usedNames);
    const nameBuf = Buffer.from(uniqueName, 'utf8');
    if (nameBuf.length > 0xffff) {
      throw new RangeError(`ZIP entry filename too long: ${uniqueName.slice(0, 80)}`);
    }

    const rawBuf = toBuffer(item.data);
    const checksum = crc32(rawBuf);
    const { dosTime, dosDate } = toDosDateTime(item.mtime);

    let method = METHOD_STORE;
    let payloadBuf = rawBuf;
    if (rawBuf.length >= 64) {
      const deflated = zlib.deflateRawSync(rawBuf);
      if (deflated.length < rawBuf.length) {
        method = METHOD_DEFLATE;
        payloadBuf = deflated;
      }
    }

    // Local File Header (30 bytes + filename)
    const localHeader = Buffer.alloc(30);
    localHeader.writeUInt32LE(LOCAL_FILE_HEADER_SIG, 0);
    localHeader.writeUInt16LE(VERSION_NEEDED, 4);
    localHeader.writeUInt16LE(UTF8_GENERAL_FLAG, 6);
    localHeader.writeUInt16LE(method, 8);
    localHeader.writeUInt16LE(dosTime, 10);
    localHeader.writeUInt16LE(dosDate, 12);
    localHeader.writeUInt32LE(checksum, 14);
    localHeader.writeUInt32LE(payloadBuf.length, 18);
    localHeader.writeUInt32LE(rawBuf.length, 22);
    localHeader.writeUInt16LE(nameBuf.length, 26);
    localHeader.writeUInt16LE(0, 28); // extra field length

    localParts.push(localHeader, nameBuf, payloadBuf);

    // Central Directory File Header (46 bytes + filename)
    const centralHeader = Buffer.alloc(46);
    centralHeader.writeUInt32LE(CENTRAL_DIR_HEADER_SIG, 0);
    centralHeader.writeUInt16LE(VERSION_MADE_BY_UNIX, 4);
    centralHeader.writeUInt16LE(VERSION_NEEDED, 6);
    centralHeader.writeUInt16LE(UTF8_GENERAL_FLAG, 8);
    centralHeader.writeUInt16LE(method, 10);
    centralHeader.writeUInt16LE(dosTime, 12);
    centralHeader.writeUInt16LE(dosDate, 14);
    centralHeader.writeUInt32LE(checksum, 16);
    centralHeader.writeUInt32LE(payloadBuf.length, 20);
    centralHeader.writeUInt32LE(rawBuf.length, 24);
    centralHeader.writeUInt16LE(nameBuf.length, 28);
    centralHeader.writeUInt16LE(0, 30); // extra field length
    centralHeader.writeUInt16LE(0, 32); // file comment length
    centralHeader.writeUInt16LE(0, 34); // disk number start
    centralHeader.writeUInt16LE(0, 36); // internal file attributes
    centralHeader.writeUInt32LE(UNIX_FILE_ATTRS, 38); // external file attributes
    centralHeader.writeUInt32LE(localOffset, 42); // relative offset of local header

    centralParts.push(centralHeader, nameBuf);

    localOffset += localHeader.length + nameBuf.length + payloadBuf.length;
  }

  const centralDirBuf = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(END_OF_CENTRAL_DIR_SIG, 0);
  eocd.writeUInt16LE(0, 4); // number of this disk
  eocd.writeUInt16LE(0, 6); // disk where central directory starts
  eocd.writeUInt16LE(list.length, 8); // entries on this disk
  eocd.writeUInt16LE(list.length, 10); // total entries
  eocd.writeUInt32LE(centralDirBuf.length, 12); // size of central directory
  eocd.writeUInt32LE(localOffset, 16); // offset of start of central directory
  eocd.writeUInt16LE(0, 20); // comment length

  return Buffer.concat([...localParts, centralDirBuf, eocd]);
}

/**
 * Parses and verifies all entries in a ZIP buffer (Local Headers, Central Directory,
 * UTF-8 filenames, CRC-32 checksums, and inflated payloads).
 *
 * @param {Buffer | Uint8Array} zipInput
 * @returns {Array<{
 *   name: string,
 *   data: Buffer,
 *   method: number,
 *   flags: number,
 *   crc32: number,
 *   compressedSize: number,
 *   uncompressedSize: number,
 *   dosTime: number,
 *   dosDate: number,
 * }>}
 */
export function parseZipEntries(zipInput) {
  const buf = toBuffer(zipInput);
  if (buf.length < 22) {
    throw new Error('Invalid ZIP buffer: smaller than EOCD minimum size');
  }

  // Locate End of Central Directory Record from the end of the buffer
  const minOffset = Math.max(0, buf.length - 22 - 0xffff);
  let eocdOffset = -1;
  for (let i = buf.length - 22; i >= minOffset; i--) {
    if (buf.readUInt32LE(i) === END_OF_CENTRAL_DIR_SIG) {
      const commentLen = buf.readUInt16LE(i + 20);
      if (i + 22 + commentLen === buf.length) {
        eocdOffset = i;
        break;
      }
    }
  }
  if (eocdOffset < 0) {
    throw new Error('Invalid ZIP buffer: End of Central Directory record not found');
  }

  const totalEntries = buf.readUInt16LE(eocdOffset + 10);
  const cdSize = buf.readUInt32LE(eocdOffset + 12);
  const cdOffset = buf.readUInt32LE(eocdOffset + 16);
  if (cdOffset + cdSize > eocdOffset) {
    throw new Error('Invalid ZIP buffer: Central Directory exceeds EOCD boundary');
  }

  const results = [];
  let cursor = cdOffset;

  for (let i = 0; i < totalEntries; i++) {
    if (cursor + 46 > cdOffset + cdSize) {
      throw new Error(`Invalid ZIP buffer: truncated Central Directory header at entry ${i}`);
    }
    const cdSig = buf.readUInt32LE(cursor);
    if (cdSig !== CENTRAL_DIR_HEADER_SIG) {
      throw new Error(`Invalid ZIP buffer: bad Central Directory signature 0x${cdSig.toString(16)}`);
    }

    const flags = buf.readUInt16LE(cursor + 8);
    const method = buf.readUInt16LE(cursor + 10);
    const dosTime = buf.readUInt16LE(cursor + 12);
    const dosDate = buf.readUInt16LE(cursor + 14);
    const expectedCrc = buf.readUInt32LE(cursor + 16);
    const compressedSize = buf.readUInt32LE(cursor + 20);
    const uncompressedSize = buf.readUInt32LE(cursor + 24);
    const nameLen = buf.readUInt16LE(cursor + 28);
    const extraLen = buf.readUInt16LE(cursor + 30);
    const commentLen = buf.readUInt16LE(cursor + 32);
    const localHeaderOffset = buf.readUInt32LE(cursor + 42);

    const cdName = buf.subarray(cursor + 46, cursor + 46 + nameLen).toString('utf8');
    cursor += 46 + nameLen + extraLen + commentLen;

    // Validate corresponding Local File Header
    if (localHeaderOffset + 30 > cdOffset) {
      throw new Error(`Invalid ZIP buffer: Local Header out of bounds for ${cdName}`);
    }
    const localSig = buf.readUInt32LE(localHeaderOffset);
    if (localSig !== LOCAL_FILE_HEADER_SIG) {
      throw new Error(`Invalid ZIP buffer: bad Local Header signature for ${cdName}`);
    }

    const localFlags = buf.readUInt16LE(localHeaderOffset + 6);
    const localMethod = buf.readUInt16LE(localHeaderOffset + 8);
    const localCrc = buf.readUInt32LE(localHeaderOffset + 14);
    const localCompSize = buf.readUInt32LE(localHeaderOffset + 18);
    const localUncompSize = buf.readUInt32LE(localHeaderOffset + 22);
    const localNameLen = buf.readUInt16LE(localHeaderOffset + 26);
    const localExtraLen = buf.readUInt16LE(localHeaderOffset + 28);
    const localName = buf
      .subarray(localHeaderOffset + 30, localHeaderOffset + 30 + localNameLen)
      .toString('utf8');

    if (localName !== cdName) {
      throw new Error(`ZIP header mismatch: local name "${localName}" != CD name "${cdName}"`);
    }
    if (localFlags !== flags) {
      throw new Error(`ZIP header mismatch: local flags 0x${localFlags.toString(16)} != CD flags 0x${flags.toString(16)}`);
    }
    if (localMethod !== method) {
      throw new Error(`ZIP header mismatch: local method ${localMethod} != CD method ${method}`);
    }
    if ((flags & 0x0008) === 0 && (localCrc !== expectedCrc || localCompSize !== compressedSize || localUncompSize !== uncompressedSize)) {
      throw new Error(`ZIP header mismatch: local metadata differs from CD for "${cdName}"`);
    }

    const dataStart = localHeaderOffset + 30 + localNameLen + localExtraLen;
    const dataEnd = dataStart + compressedSize;
    if (dataEnd > cdOffset) {
      throw new Error(`Invalid ZIP buffer: payload out of bounds for "${cdName}"`);
    }

    const compressedSlice = buf.subarray(dataStart, dataEnd);
    let data;
    if (method === METHOD_STORE) {
      data = Buffer.from(compressedSlice);
    } else if (method === METHOD_DEFLATE) {
      data = zlib.inflateRawSync(compressedSlice);
    } else {
      throw new Error(`Unsupported ZIP compression method ${method} for "${cdName}"`);
    }

    if (data.length !== uncompressedSize) {
      throw new Error(`ZIP size mismatch for "${cdName}": expected ${uncompressedSize}, got ${data.length}`);
    }
    const actualCrc = crc32(data);
    if (actualCrc !== expectedCrc) {
      throw new Error(
        `ZIP CRC-32 mismatch for "${cdName}": expected 0x${expectedCrc.toString(16)}, got 0x${actualCrc.toString(16)}`
      );
    }

    results.push({
      name: cdName,
      data,
      method,
      flags,
      crc32: actualCrc,
      compressedSize,
      uncompressedSize,
      dosTime,
      dosDate,
    });
  }

  return results;
}
