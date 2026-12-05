/**
 * qr-code.js - 外部ライブラリ・通信不要の純粋JS QRコード生成エンジン (ISO/IEC 18004 準拠)
 *
 * - Byteモード (UTF-8) で Version 1〜40 に自動対応
 * - 誤り訂正レベル M（長文時は L へ自動フォールバックし最大 2,953 bytes まで対応）
 * - SVG 出力および Canvas 経由の PNG Data URL 出力に対応
 */

// Version 1..40 の容量・ECブロック仕様: [totalCodewords, ecPerBlock, g1Blocks, g1DataCW, g2Blocks, g2DataCW]
const ECC_TABLE_L = [
  null,
  [26, 7, 1, 19, 0, 0],
  [44, 10, 1, 34, 0, 0],
  [70, 15, 1, 55, 0, 0],
  [100, 20, 1, 80, 0, 0],
  [134, 26, 1, 108, 0, 0],
  [172, 18, 2, 68, 0, 0],
  [196, 20, 2, 78, 0, 0],
  [242, 24, 2, 97, 0, 0],
  [292, 30, 2, 116, 0, 0],
  [346, 18, 2, 68, 2, 69],
  [404, 20, 4, 81, 0, 0],
  [466, 24, 2, 92, 2, 93],
  [532, 26, 4, 107, 0, 0],
  [581, 30, 3, 115, 1, 116],
  [655, 22, 5, 87, 1, 88],
  [733, 24, 5, 98, 1, 99],
  [815, 28, 1, 107, 5, 108],
  [901, 30, 5, 120, 1, 121],
  [991, 28, 3, 113, 4, 114],
  [1085, 28, 3, 107, 5, 108],
  [1156, 28, 4, 116, 4, 117],
  [1258, 28, 2, 111, 7, 112],
  [1364, 30, 4, 121, 5, 122],
  [1474, 30, 6, 117, 4, 118],
  [1588, 26, 8, 106, 4, 107],
  [1706, 28, 10, 114, 2, 115],
  [1828, 30, 8, 122, 4, 123],
  [1921, 30, 3, 117, 10, 118],
  [2051, 30, 7, 116, 7, 117],
  [2185, 30, 5, 115, 10, 116],
  [2323, 30, 13, 115, 3, 116],
  [2465, 30, 17, 115, 0, 0],
  [2611, 30, 17, 115, 1, 116],
  [2761, 30, 13, 115, 6, 116],
  [2876, 30, 12, 121, 7, 122],
  [3034, 30, 6, 121, 14, 122],
  [3196, 30, 17, 122, 4, 123],
  [3362, 30, 4, 122, 18, 123],
  [3532, 30, 20, 117, 4, 118],
  [3706, 30, 19, 118, 6, 119],
];

const ECC_TABLE_M = [
  null,
  [26, 10, 1, 16, 0, 0],
  [44, 16, 1, 28, 0, 0],
  [70, 26, 1, 44, 0, 0],
  [100, 18, 2, 32, 0, 0],
  [134, 24, 2, 43, 0, 0],
  [172, 16, 4, 27, 0, 0],
  [196, 18, 4, 31, 0, 0],
  [242, 22, 2, 38, 2, 39],
  [292, 22, 3, 36, 2, 37],
  [346, 26, 4, 43, 1, 44],
  [404, 30, 1, 50, 4, 51],
  [466, 22, 6, 36, 2, 37],
  [532, 22, 8, 37, 1, 38],
  [581, 24, 4, 40, 5, 41],
  [655, 24, 5, 41, 5, 42],
  [733, 28, 7, 45, 3, 46],
  [815, 28, 10, 46, 1, 47],
  [901, 26, 9, 43, 4, 44],
  [991, 26, 3, 44, 11, 45],
  [1085, 26, 3, 41, 13, 42],
  [1156, 26, 17, 42, 0, 0],
  [1258, 28, 17, 46, 0, 0],
  [1364, 28, 4, 47, 14, 48],
  [1474, 28, 6, 45, 14, 46],
  [1588, 28, 8, 47, 13, 48],
  [1706, 28, 19, 46, 4, 47],
  [1828, 28, 22, 45, 3, 46],
  [1921, 28, 3, 45, 23, 46],
  [2051, 28, 21, 45, 7, 46],
  [2185, 28, 19, 47, 10, 48],
  [2323, 28, 2, 46, 29, 47],
  [2465, 28, 10, 46, 23, 47],
  [2611, 28, 14, 46, 21, 47],
  [2761, 28, 14, 46, 23, 47],
  [2876, 28, 12, 47, 26, 48],
  [3034, 28, 6, 47, 34, 48],
  [3196, 28, 29, 46, 14, 47],
  [3362, 28, 13, 46, 32, 47],
  [3532, 28, 40, 47, 7, 48],
  [3706, 28, 18, 47, 31, 48],
];

const ALIGNMENT_CENTERS = [
  [],
  [],
  [6, 18],
  [6, 22],
  [6, 26],
  [6, 30],
  [6, 34],
  [6, 22, 38],
  [6, 24, 42],
  [6, 26, 46],
  [6, 28, 50],
  [6, 30, 54],
  [6, 32, 58],
  [6, 34, 62],
  [6, 26, 46, 66],
  [6, 26, 48, 70],
  [6, 26, 50, 74],
  [6, 30, 54, 78],
  [6, 30, 56, 82],
  [6, 30, 58, 86],
  [6, 34, 62, 90],
  [6, 28, 50, 72, 94],
  [6, 26, 50, 74, 98],
  [6, 30, 54, 78, 102],
  [6, 28, 54, 80, 106],
  [6, 32, 58, 84, 110],
  [6, 30, 58, 86, 114],
  [6, 34, 62, 90, 118],
  [6, 26, 50, 74, 98, 122],
  [6, 30, 54, 78, 102, 126],
  [6, 26, 52, 78, 104, 130],
  [6, 30, 56, 82, 108, 134],
  [6, 34, 60, 86, 112, 138],
  [6, 30, 58, 86, 114, 142],
  [6, 34, 62, 90, 118, 146],
  [6, 30, 54, 78, 102, 126, 150],
  [6, 24, 50, 76, 102, 128, 154],
  [6, 28, 54, 80, 106, 132, 158],
  [6, 32, 58, 84, 110, 136, 162],
  [6, 26, 54, 82, 110, 138, 166],
  [6, 30, 58, 86, 114, 142, 170],
];

// GF(256) テーブル (原始多項式 0x11D)
const GF_EXP = new Uint8Array(512);
const GF_LOG = new Uint8Array(256);
(() => {
  let x = 1;
  for (let i = 0; i < 255; i++) {
    GF_EXP[i] = x;
    GF_LOG[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d;
  }
  for (let i = 255; i < 512; i++) {
    GF_EXP[i] = GF_EXP[i - 255];
  }
})();

function gfMul(a, b) {
  if (a === 0 || b === 0) return 0;
  return GF_EXP[GF_LOG[a] + GF_LOG[b]];
}

const RS_POLY_CACHE = new Map();
function getRsGeneratorPoly(degree) {
  if (RS_POLY_CACHE.has(degree)) return RS_POLY_CACHE.get(degree);
  let poly = new Uint8Array([1]);
  for (let i = 0; i < degree; i++) {
    const next = new Uint8Array(poly.length + 1);
    const factor = GF_EXP[i];
    for (let j = 0; j < poly.length; j++) {
      next[j] ^= poly[j];
      next[j + 1] ^= gfMul(poly[j], factor);
    }
    poly = next;
  }
  RS_POLY_CACHE.set(degree, poly);
  return poly;
}

function computeRsEcc(data, ecCount) {
  const gen = getRsGeneratorPoly(ecCount);
  const res = new Uint8Array(ecCount);
  for (let i = 0; i < data.length; i++) {
    const factor = data[i] ^ res[0];
    for (let j = 0; j < ecCount - 1; j++) {
      res[j] = res[j + 1];
    }
    res[ecCount - 1] = 0;
    if (factor !== 0) {
      for (let j = 0; j < ecCount; j++) {
        res[j] ^= gfMul(gen[j + 1], factor);
      }
    }
  }
  return res;
}

function chooseVersionAndEcc(byteLen, preferredEcc = 'M') {
  const tryOrder = preferredEcc === 'L' ? ['L'] : ['M', 'L'];
  for (const ecc of tryOrder) {
    const table = ecc === 'L' ? ECC_TABLE_L : ECC_TABLE_M;
    for (let v = 1; v <= 40; v++) {
      const [, , g1b, g1d, g2b, g2d] = table[v];
      const totalDataBytes = g1b * g1d + g2b * g2d;
      const headerBits = 4 + (v >= 10 ? 16 : 8);
      const maxDataBytes = Math.floor((totalDataBytes * 8 - headerBits) / 8);
      if (byteLen <= maxDataBytes) {
        return { version: v, ecc, spec: table[v], totalDataBytes };
      }
    }
  }
  throw new Error(`QR payload too long (${byteLen} bytes)`);
}

function buildCodewords(bytes, version, spec, totalDataBytes) {
  const [, ecPerBlock, g1b, g1d, g2b, g2d] = spec;
  const bits = [];
  const pushBits = (val, len) => {
    for (let i = len - 1; i >= 0; i--) {
      bits.push((val >>> i) & 1);
    }
  };

  // Byte mode (0100)
  pushBits(0b0100, 4);
  pushBits(bytes.length, version >= 10 ? 16 : 8);
  for (let i = 0; i < bytes.length; i++) {
    pushBits(bytes[i], 8);
  }

  const maxBits = totalDataBytes * 8;
  const termLen = Math.min(4, maxBits - bits.length);
  for (let i = 0; i < termLen; i++) bits.push(0);
  while (bits.length % 8 !== 0) bits.push(0);

  const dataBytes = new Uint8Array(totalDataBytes);
  let byteIdx = 0;
  for (let i = 0; i < bits.length; i += 8) {
    let b = 0;
    for (let j = 0; j < 8; j++) b = (b << 1) | bits[i + j];
    dataBytes[byteIdx++] = b;
  }
  const padBytes = [0xec, 0x11];
  let padIdx = 0;
  while (byteIdx < totalDataBytes) {
    dataBytes[byteIdx++] = padBytes[padIdx % 2];
    padIdx++;
  }

  // ブロック分割と RS 計算
  const dataBlocks = [];
  const ecBlocks = [];
  let offset = 0;
  for (let i = 0; i < g1b; i++) {
    const blk = dataBytes.subarray(offset, offset + g1d);
    dataBlocks.push(blk);
    ecBlocks.push(computeRsEcc(blk, ecPerBlock));
    offset += g1d;
  }
  for (let i = 0; i < g2b; i++) {
    const blk = dataBytes.subarray(offset, offset + g2d);
    dataBlocks.push(blk);
    ecBlocks.push(computeRsEcc(blk, ecPerBlock));
    offset += g2d;
  }

  const maxDataLen = Math.max(g1d, g2d);
  const totalOut = totalDataBytes + (g1b + g2b) * ecPerBlock;
  const out = new Uint8Array(totalOut);
  let k = 0;

  for (let i = 0; i < maxDataLen; i++) {
    for (let b = 0; b < dataBlocks.length; b++) {
      if (i < dataBlocks[b].length) out[k++] = dataBlocks[b][i];
    }
  }
  for (let i = 0; i < ecPerBlock; i++) {
    for (let b = 0; b < ecBlocks.length; b++) {
      out[k++] = ecBlocks[b][i];
    }
  }
  return out;
}

function drawFinder(grid, isFunc, size, row, col) {
  for (let dr = -1; dr <= 7; dr++) {
    const r = row + dr;
    if (r < 0 || r >= size) continue;
    for (let dc = -1; dc <= 7; dc++) {
      const c = col + dc;
      if (c < 0 || c >= size) continue;
      const inOuter = dr >= 0 && dr <= 6 && dc >= 0 && dc <= 6;
      const isDark = inOuter && (
        dr === 0 || dr === 6 || dc === 0 || dc === 6
        || (dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4)
      );
      grid[r * size + c] = isDark ? 1 : 0;
      isFunc[r * size + c] = 1;
    }
  }
}

function drawAlignment(grid, isFunc, size, cr, cc) {
  for (let dr = -2; dr <= 2; dr++) {
    for (let dc = -2; dc <= 2; dc++) {
      const isDark = Math.abs(dr) === 2 || Math.abs(dc) === 2 || (dr === 0 && dc === 0);
      const idx = (cr + dr) * size + (cc + dc);
      grid[idx] = isDark ? 1 : 0;
      isFunc[idx] = 1;
    }
  }
}

function computeFormatBits(ecc, maskId) {
  const eccVal = ecc === 'L' ? 1 : 0; // L=01, M=00
  const data = (eccVal << 3) | maskId;
  let rem = data << 10;
  for (let i = 14; i >= 10; i--) {
    if ((rem >>> i) & 1) rem ^= 0x537 << (i - 10);
  }
  return ((data << 10) | rem) ^ 0x5412;
}

function computeVersionBits(version) {
  let rem = version << 12;
  for (let i = 17; i >= 12; i--) {
    if ((rem >>> i) & 1) rem ^= 0x1f25 << (i - 12);
  }
  return (version << 12) | rem;
}

function applyFormatAndVersion(grid, size, version, ecc, maskId) {
  const fmt = computeFormatBits(ecc, maskId);
  for (let i = 0; i < 15; i++) {
    const bit = (fmt >>> i) & 1;
    // 左上周辺 (MSB=14 から LSB=0)
    if (i < 6) {
      grid[i * size + 8] = bit;
    } else if (i < 8) {
      grid[(i + 1) * size + 8] = bit;
    } else {
      grid[(size - 15 + i) * size + 8] = bit;
    }

    if (i < 8) {
      grid[8 * size + (size - 1 - i)] = bit;
    } else if (i < 9) {
      grid[8 * size + 7] = bit;
    } else {
      grid[8 * size + (14 - i)] = bit;
    }
  }
  // Dark Module
  grid[(size - 8) * size + 8] = 1;

  if (version >= 7) {
    const verBits = computeVersionBits(version);
    for (let i = 0; i < 18; i++) {
      const bit = (verBits >>> i) & 1;
      const a = Math.floor(i / 3);
      const b = size - 11 + (i % 3);
      grid[a * size + b] = bit;
      grid[b * size + a] = bit;
    }
  }
}

function evaluatePenalty(grid, size) {
  let penalty = 0;

  // N1: 同色5連続以上（横・縦）
  for (let r = 0; r < size; r++) {
    let runColor = grid[r * size];
    let runLen = 1;
    for (let c = 1; c < size; c++) {
      const v = grid[r * size + c];
      if (v === runColor) {
        runLen++;
      } else {
        if (runLen >= 5) penalty += 3 + (runLen - 5);
        runColor = v;
        runLen = 1;
      }
    }
    if (runLen >= 5) penalty += 3 + (runLen - 5);
  }
  for (let c = 0; c < size; c++) {
    let runColor = grid[c];
    let runLen = 1;
    for (let r = 1; r < size; r++) {
      const v = grid[r * size + c];
      if (v === runColor) {
        runLen++;
      } else {
        if (runLen >= 5) penalty += 3 + (runLen - 5);
        runColor = v;
        runLen = 1;
      }
    }
    if (runLen >= 5) penalty += 3 + (runLen - 5);
  }

  // N2: 2x2 同色ブロック
  for (let r = 0; r < size - 1; r++) {
    for (let c = 0; c < size - 1; c++) {
      const v = grid[r * size + c];
      if (
        v === grid[r * size + c + 1]
        && v === grid[(r + 1) * size + c]
        && v === grid[(r + 1) * size + c + 1]
      ) {
        penalty += 3;
      }
    }
  }

  // N3: 1:1:3:1:1 パターン前後4白 (10111010000 または 00001011101)
  for (let r = 0; r < size; r++) {
    for (let c = 0; c <= size - 11; c++) {
      const rowBase = r * size + c;
      const p1 = grid[rowBase] === 1 && grid[rowBase + 1] === 0 && grid[rowBase + 2] === 1
        && grid[rowBase + 3] === 1 && grid[rowBase + 4] === 1 && grid[rowBase + 5] === 0
        && grid[rowBase + 6] === 1 && grid[rowBase + 7] === 0 && grid[rowBase + 8] === 0
        && grid[rowBase + 9] === 0 && grid[rowBase + 10] === 0;
      const p2 = grid[rowBase] === 0 && grid[rowBase + 1] === 0 && grid[rowBase + 2] === 0
        && grid[rowBase + 3] === 0 && grid[rowBase + 4] === 1 && grid[rowBase + 5] === 0
        && grid[rowBase + 6] === 1 && grid[rowBase + 7] === 1 && grid[rowBase + 8] === 1
        && grid[rowBase + 9] === 0 && grid[rowBase + 10] === 1;
      if (p1 || p2) penalty += 40;
    }
  }
  for (let c = 0; c < size; c++) {
    for (let r = 0; r <= size - 11; r++) {
      const p1 = grid[r * size + c] === 1 && grid[(r + 1) * size + c] === 0 && grid[(r + 2) * size + c] === 1
        && grid[(r + 3) * size + c] === 1 && grid[(r + 4) * size + c] === 1 && grid[(r + 5) * size + c] === 0
        && grid[(r + 6) * size + c] === 1 && grid[(r + 7) * size + c] === 0 && grid[(r + 8) * size + c] === 0
        && grid[(r + 9) * size + c] === 0 && grid[(r + 10) * size + c] === 0;
      const p2 = grid[r * size + c] === 0 && grid[(r + 1) * size + c] === 0 && grid[(r + 2) * size + c] === 0
        && grid[(r + 3) * size + c] === 0 && grid[(r + 4) * size + c] === 1 && grid[(r + 5) * size + c] === 0
        && grid[(r + 6) * size + c] === 1 && grid[(r + 7) * size + c] === 1 && grid[(r + 8) * size + c] === 1
        && grid[(r + 9) * size + c] === 0 && grid[(r + 10) * size + c] === 1;
      if (p1 || p2) penalty += 40;
    }
  }

  // N4: 黒モジュール比率 50% からの乖離
  let darkCount = 0;
  for (let i = 0; i < grid.length; i++) darkCount += grid[i];
  const percent = (darkCount * 100) / grid.length;
  const k = Math.min(Math.abs(Math.floor(percent / 5) * 5 - 50), Math.abs(Math.ceil(percent / 5) * 5 - 50)) / 5;
  penalty += k * 10;

  return penalty;
}

function maskCondition(maskId, r, c) {
  switch (maskId) {
    case 0: return ((r + c) & 1) === 0;
    case 1: return (r & 1) === 0;
    case 2: return (c % 3) === 0;
    case 3: return ((r + c) % 3) === 0;
    case 4: return (((r >> 1) + Math.floor(c / 3)) & 1) === 0;
    case 5: return ((r * c) % 2) + ((r * c) % 3) === 0;
    case 6: return ((((r * c) % 2) + ((r * c) % 3)) & 1) === 0;
    case 7: return ((((r + c) % 2) + ((r * c) % 3)) & 1) === 0;
    default: return false;
  }
}

/**
 * 文字列を QR コードマトリクスへエンコードする
 * @param {string} text
 * @param {{ ecc?: 'M'|'L' }} [options]
 * @returns {{ version: number, ecc: 'M'|'L', size: number, modules: Uint8Array }}
 */
export function encodeQrMatrix(text, { ecc: preferredEcc = 'M' } = {}) {
  const bytes = new TextEncoder().encode(String(text ?? ''));
  const { version, ecc, spec, totalDataBytes } = chooseVersionAndEcc(bytes.length, preferredEcc);
  const codewords = buildCodewords(bytes, version, spec, totalDataBytes);

  const size = version * 4 + 17;
  const baseGrid = new Uint8Array(size * size);
  const isFunc = new Uint8Array(size * size);

  // 1. Finder + Separator
  drawFinder(baseGrid, isFunc, size, 0, 0);
  drawFinder(baseGrid, isFunc, size, 0, size - 7);
  drawFinder(baseGrid, isFunc, size, size - 7, 0);

  // 2. Timing Patterns
  for (let i = 8; i < size - 8; i++) {
    const dark = (i & 1) === 0 ? 1 : 0;
    baseGrid[6 * size + i] = dark;
    isFunc[6 * size + i] = 1;
    baseGrid[i * size + 6] = dark;
    isFunc[i * size + 6] = 1;
  }

  // 3. Alignment Patterns
  const centers = ALIGNMENT_CENTERS[version] || [];
  for (const cr of centers) {
    for (const cc of centers) {
      if (isFunc[cr * size + cc]) continue;
      drawAlignment(baseGrid, isFunc, size, cr, cc);
    }
  }

  // 4. Format Information 予約領域 & Dark Module
  for (let i = 0; i <= 8; i++) {
    isFunc[8 * size + i] = 1;
    isFunc[i * size + 8] = 1;
  }
  for (let i = 0; i < 8; i++) {
    isFunc[8 * size + (size - 1 - i)] = 1;
  }
  for (let i = 0; i < 7; i++) {
    isFunc[(size - 1 - i) * size + 8] = 1;
  }
  baseGrid[(size - 8) * size + 8] = 1;
  isFunc[(size - 8) * size + 8] = 1;

  // 5. Version Information 予約領域 (Version >= 7)
  if (version >= 7) {
    for (let i = 0; i < 6; i++) {
      for (let j = 0; j < 3; j++) {
        isFunc[i * size + (size - 11 + j)] = 1;
        isFunc[(size - 11 + j) * size + i] = 1;
      }
    }
  }

  // 6. データビットをジグザグ配置
  let bitIndex = 0;
  const totalDataBits = codewords.length * 8;
  let col = size - 1;
  let upward = true;
  while (col > 0) {
    if (col === 6) col--;
    for (let step = 0; step < size; step++) {
      const r = upward ? size - 1 - step : step;
      for (let dx = 0; dx < 2; dx++) {
        const c = col - dx;
        const idx = r * size + c;
        if (isFunc[idx]) continue;
        let bit = 0;
        if (bitIndex < totalDataBits) {
          bit = (codewords[bitIndex >> 3] >>> (7 - (bitIndex & 7))) & 1;
          bitIndex++;
        }
        baseGrid[idx] = bit;
      }
    }
    col -= 2;
    upward = !upward;
  }

  // 7. マスク 0..7 を評価し最小ペナルティを選択
  let bestMask = 0;
  let bestScore = Infinity;
  let bestGrid = null;

  for (let maskId = 0; maskId < 8; maskId++) {
    const candidate = new Uint8Array(baseGrid);
    for (let r = 0; r < size; r++) {
      for (let c = 0; c < size; c++) {
        const idx = r * size + c;
        if (!isFunc[idx] && maskCondition(maskId, r, c)) {
          candidate[idx] ^= 1;
        }
      }
    }
    applyFormatAndVersion(candidate, size, version, ecc, maskId);
    const score = evaluatePenalty(candidate, size);
    if (score < bestScore) {
      bestScore = score;
      bestMask = maskId;
      bestGrid = candidate;
    }
  }

  return { version, ecc, maskId: bestMask, size, modules: bestGrid };
}

/**
 * QR コードを軽量な SVG マークアップとして描画する
 */
export function renderQrSvg(text, { margin = 4, dark = '#04101c', light = '#ffffff', ariaLabel = 'QRコード' } = {}) {
  const { size, modules } = encodeQrMatrix(text);
  const fullSize = size + margin * 2;
  const parts = [];

  for (let r = 0; r < size; r++) {
    let runStart = -1;
    for (let c = 0; c <= size; c++) {
      const isDark = c < size && modules[r * size + c] === 1;
      if (isDark && runStart === -1) {
        runStart = c;
      } else if (!isDark && runStart !== -1) {
        const w = c - runStart;
        parts.push(`M${runStart + margin},${r + margin}h${w}v1h-${w}z`);
        runStart = -1;
      }
    }
  }

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${fullSize} ${fullSize}" shape-rendering="crispEdges" role="img" aria-label="${ariaLabel}"><rect width="${fullSize}" height="${fullSize}" fill="${light}"/><path d="${parts.join('')}" fill="${dark}"/></svg>`;
}

/**
 * ブラウザ上で QR コードの PNG Data URL を生成する（ダウンロード用）
 */
export function renderQrDataUrl(text, { scale = 8, margin = 4, dark = '#04101c', light = '#ffffff' } = {}) {
  const { size, modules } = encodeQrMatrix(text);
  const fullSize = size + margin * 2;

  if (typeof document === 'undefined') {
    const svg = renderQrSvg(text, { margin, dark, light });
    return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  }

  const canvas = document.createElement('canvas');
  canvas.width = fullSize * scale;
  canvas.height = fullSize * scale;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    const svg = renderQrSvg(text, { margin, dark, light });
    return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  }

  ctx.fillStyle = light;
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = dark;
  for (let r = 0; r < size; r++) {
    for (let c = 0; c < size; c++) {
      if (modules[r * size + c] === 1) {
        ctx.fillRect((c + margin) * scale, (r + margin) * scale, scale, scale);
      }
    }
  }
  return canvas.toDataURL('image/png');
}
