/**
 * Pure JS ISO/IEC 18004 QR Code Generator (Versions 1-8, ECC Level L)
 * Zero external dependencies — renders crisp scannable SVG matrix.
 */

const EXP = new Uint8Array(512);
const LOG = new Uint8Array(256);
{
  let x = 1;
  for (let i = 0; i < 255; i++) {
    EXP[i] = x;
    LOG[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d;
  }
  for (let i = 255; i < 512; i++) EXP[i] = EXP[i - 255];
}

const gfMul = (a, b) => (a === 0 || b === 0 ? 0 : EXP[LOG[a] + LOG[b]]);

function rsGenerator(deg) {
  let poly = [1];
  for (let i = 0; i < deg; i++) {
    const next = new Array(poly.length + 1).fill(0);
    for (let j = 0; j < poly.length; j++) {
      next[j] ^= poly[j];
      next[j + 1] ^= gfMul(poly[j], EXP[i]);
    }
    poly = next;
  }
  return poly;
}

function rsEncode(data, ecCount) {
  const gen = rsGenerator(ecCount);
  const rem = new Array(ecCount).fill(0);
  for (let i = 0; i < data.length; i++) {
    const factor = data[i] ^ rem.shift();
    rem.push(0);
    if (factor !== 0) {
      for (let j = 0; j < ecCount; j++) {
        rem[j] ^= gfMul(gen[j + 1], factor);
      }
    }
  }
  return rem;
}

// [version, totalDataBytes, blockCount, blockDataBytes, ecPerBlock, alignCoords]
const VERSIONS = [
  null,
  [1, 19, 1, 19, 7, []],
  [2, 34, 1, 34, 10, [6, 18]],
  [3, 55, 1, 55, 15, [6, 22]],
  [4, 80, 1, 80, 20, [6, 26]],
  [5, 108, 1, 108, 26, [6, 30]],
  [6, 136, 2, 68, 18, [6, 34]],
  [7, 156, 2, 78, 20, [6, 22, 38]],
  [8, 194, 2, 97, 24, [6, 24, 42]],
];

function getFormatBits(mask) {
  const data = (1 << 3) | mask; // ECC Level L = 01
  let d = data << 10;
  for (let i = 4; i >= 0; i--) {
    if (d & (1 << (i + 10))) d ^= (0x537 << i);
  }
  return ((data << 10) | d) ^ 0x5412;
}

function getVersionBits(v) {
  let d = v << 12;
  for (let i = 5; i >= 0; i--) {
    if (d & (1 << (i + 12))) d ^= (0x1f25 << i);
  }
  return (v << 12) | d;
}

function toUtf8Bytes(str) {
  if (typeof TextEncoder !== 'undefined') {
    return Array.from(new TextEncoder().encode(String(str || '')));
  }
  const s = String(str || '');
  const out = [];
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c < 0x80) out.push(c);
    else if (c < 0x800) out.push(0xc0 | (c >> 6), 0x80 | (c & 0x3f));
    else out.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 0x3f), 0x80 | (c & 0x3f));
  }
  return out;
}

const MASKS = [
  (r, c) => (r + c) % 2 === 0,
  (r, c) => r % 2 === 0,
  (r, c) => c % 3 === 0,
  (r, c) => (r + c) % 3 === 0,
  (r, c) => (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0,
  (r, c) => ((r * c) % 2) + ((r * c) % 3) === 0,
  (r, c) => (((r * c) % 2) + ((r * c) % 3)) % 2 === 0,
  (r, c) => (((r + c) % 2) + ((r * c) % 3)) % 2 === 0,
];

function buildMatrix(text) {
  let bytes = toUtf8Bytes(text);
  if (bytes.length > 190) bytes = bytes.slice(0, 190);
  let verInfo = null;
  for (let v = 1; v < VERSIONS.length; v++) {
    if (bytes.length <= VERSIONS[v][1] - 2) {
      verInfo = VERSIONS[v];
      break;
    }
  }
  if (!verInfo) verInfo = VERSIONS[8];

  const [ver, totalData, blockCount, blockData, ecPerBlock, alignCoords] = verInfo;
  const size = ver * 4 + 17;

  const bits = [];
  const pushBits = (val, len) => {
    for (let i = len - 1; i >= 0; i--) bits.push((val >> i) & 1);
  };
  pushBits(0b0100, 4);
  pushBits(bytes.length, 8);
  for (const b of bytes) pushBits(b, 8);

  const maxBits = totalData * 8;
  for (let i = 0; i < 4 && bits.length < maxBits; i++) bits.push(0);
  while (bits.length % 8 !== 0) bits.push(0);

  const dataCodewords = [];
  for (let i = 0; i < bits.length; i += 8) {
    let byte = 0;
    for (let j = 0; j < 8; j++) byte = (byte << 1) | bits[i + j];
    dataCodewords.push(byte);
  }
  const pads = [0xec, 0x11];
  let pi = 0;
  while (dataCodewords.length < totalData) {
    dataCodewords.push(pads[pi++ % 2]);
  }

  const dataBlocks = [];
  const ecBlocks = [];
  for (let b = 0; b < blockCount; b++) {
    const slice = dataCodewords.slice(b * blockData, (b + 1) * blockData);
    dataBlocks.push(slice);
    ecBlocks.push(rsEncode(slice, ecPerBlock));
  }

  const finalBytes = [];
  for (let i = 0; i < blockData; i++) {
    for (let b = 0; b < blockCount; b++) finalBytes.push(dataBlocks[b][i]);
  }
  for (let i = 0; i < ecPerBlock; i++) {
    for (let b = 0; b < blockCount; b++) finalBytes.push(ecBlocks[b][i]);
  }

  const grid = Array.from({ length: size }, () => new Int8Array(size));
  const isFunc = Array.from({ length: size }, () => new Uint8Array(size));

  const setFunc = (r, c, val) => {
    if (r < 0 || c < 0 || r >= size || c >= size) return;
    grid[r][c] = val ? 1 : 0;
    isFunc[r][c] = 1;
  };

  const drawFinder = (r0, c0) => {
    for (let dr = -1; dr <= 7; dr++) {
      for (let dc = -1; dc <= 7; dc++) {
        const r = r0 + dr;
        const c = c0 + dc;
        if (r < 0 || c < 0 || r >= size || c >= size) continue;
        const onBorder = dr === 0 || dr === 6 || dc === 0 || dc === 6;
        const inCore = dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4;
        const inFinder = dr >= 0 && dr <= 6 && dc >= 0 && dc <= 6;
        setFunc(r, c, inFinder && (onBorder || inCore));
      }
    }
  };

  drawFinder(0, 0);
  drawFinder(0, size - 7);
  drawFinder(size - 7, 0);

  for (let i = 8; i < size - 8; i++) {
    setFunc(6, i, i % 2 === 0);
    setFunc(i, 6, i % 2 === 0);
  }

  for (const r of alignCoords) {
    for (const c of alignCoords) {
      if ((r === 6 && c === 6) || (r === 6 && c === size - 7) || (r === size - 7 && c === 6)) continue;
      for (let dr = -2; dr <= 2; dr++) {
        for (let dc = -2; dc <= 2; dc++) {
          const dist = Math.max(Math.abs(dr), Math.abs(dc));
          setFunc(r + dr, c + dc, dist !== 1);
        }
      }
    }
  }

  setFunc(size - 8, 8, 1);

  for (let i = 0; i <= 8; i++) {
    if (i !== 6) {
      isFunc[8][i] = 1;
      isFunc[i][8] = 1;
    }
  }
  for (let i = 0; i < 8; i++) isFunc[8][size - 1 - i] = 1;
  for (let i = 0; i < 7; i++) isFunc[size - 1 - i][8] = 1;

  if (ver >= 7) {
    const vBits = getVersionBits(ver);
    for (let i = 0; i < 18; i++) {
      const bit = (vBits >> i) & 1;
      const a = Math.floor(i / 3);
      const b = (i % 3) + size - 11;
      setFunc(a, b, bit);
      setFunc(b, a, bit);
    }
  }

  const finalBits = [];
  for (const b of finalBytes) {
    for (let i = 7; i >= 0; i--) finalBits.push((b >> i) & 1);
  }

  let bitIdx = 0;
  let upward = true;
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let step = 0; step < size; step++) {
      const r = upward ? size - 1 - step : step;
      for (let dx = 0; dx < 2; dx++) {
        const c = right - dx;
        if (!isFunc[r][c]) {
          grid[r][c] = bitIdx < finalBits.length ? finalBits[bitIdx++] : 0;
        }
      }
    }
    upward = !upward;
  }

  const writeFormat = (mat, mask) => {
    const fBits = getFormatBits(mask);
    for (let i = 0; i <= 5; i++) mat[8][i] = (fBits >> (14 - i)) & 1;
    mat[8][7] = (fBits >> 8) & 1;
    mat[8][8] = (fBits >> 7) & 1;
    mat[7][8] = (fBits >> 6) & 1;
    for (let i = 0; i <= 5; i++) mat[5 - i][8] = (fBits >> (5 - i)) & 1;

    for (let i = 0; i <= 6; i++) mat[size - 1 - i][8] = (fBits >> (14 - i)) & 1;
    for (let i = 0; i <= 7; i++) mat[8][size - 8 + i] = (fBits >> (7 - i)) & 1;
  };

  const scoreMatrix = (mat) => {
    let score = 0;
    for (let r = 0; r < size; r++) {
      let run = 1;
      for (let c = 1; c < size; c++) {
        if (mat[r][c] === mat[r][c - 1]) {
          run++;
          if (run === 5) score += 3;
          else if (run > 5) score += 1;
        } else run = 1;
      }
    }
    for (let c = 0; c < size; c++) {
      let run = 1;
      for (let r = 1; r < size; r++) {
        if (mat[r][c] === mat[r - 1][c]) {
          run++;
          if (run === 5) score += 3;
          else if (run > 5) score += 1;
        } else run = 1;
      }
    }
    for (let r = 0; r < size - 1; r++) {
      for (let c = 0; c < size - 1; c++) {
        const v = mat[r][c];
        if (v === mat[r][c + 1] && v === mat[r + 1][c] && v === mat[r + 1][c + 1]) score += 3;
      }
    }
    return score;
  };

  let bestMask = 0;
  let bestScore = Infinity;
  let bestMat = null;
  for (let m = 0; m < 8; m++) {
    const mat = grid.map((row) => Int8Array.from(row));
    const fn = MASKS[m];
    for (let r = 0; r < size; r++) {
      for (let c = 0; c < size; c++) {
        if (!isFunc[r][c] && fn(r, c)) mat[r][c] ^= 1;
      }
    }
    writeFormat(mat, m);
    const sc = scoreMatrix(mat);
    if (sc < bestScore) {
      bestScore = sc;
      bestMask = m;
      bestMat = mat;
    }
  }

  return { size, matrix: bestMat, version: ver, mask: bestMask };
}

export function renderQrSvg(text, size = 180) {
  const { size: matSize, matrix } = buildMatrix(text);
  const quiet = 4;
  const total = matSize + quiet * 2;
  let path = '';
  for (let r = 0; r < matSize; r++) {
    for (let c = 0; c < matSize; c++) {
      if (matrix[r][c]) {
        path += `M${c + quiet},${r + quiet}h1v1h-1z`;
      }
    }
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${total} ${total}" shape-rendering="crispEdges"><rect width="${total}" height="${total}" fill="#ffffff"/><path d="${path}" fill="#07090D"/></svg>`;
}
