// 100% Local ISO/IEC 18004 QR Code Generator (Byte Mode, ECC Level L, Versions 1-10)
// Zero network calls — secret sync keys never leave the device.

// [version]: [totalCodewords, ecCodewordsPerBlock, numBlocks, alignCoords]
const VERSION_TABLE = {
  1:  [26,   7, 1, []],
  2:  [44,  10, 1, [6, 18]],
  3:  [70,  15, 1, [6, 22]],
  4:  [100, 20, 1, [6, 26]],
  5:  [134, 26, 1, [6, 30]],
  6:  [172, 18, 2, [6, 34]],
  7:  [196, 20, 2, [6, 22, 38]],
  8:  [242, 24, 2, [6, 24, 42]],
  9:  [292, 30, 2, [6, 26, 46]],
  10: [346, 18, 4, [6, 28, 50]] // Note: V10-L uses 2 blocks of (68 data + 18 ec) + 2 blocks of (69 data + 18 ec)
};

// GF(256) with primitive polynomial 0x11D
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
  for (let i = 255; i < 512; i++) GF_EXP[i] = GF_EXP[i - 255];
})();

function gfMul(a, b) {
  if (a === 0 || b === 0) return 0;
  return GF_EXP[GF_LOG[a] + GF_LOG[b]];
}

function rsGeneratorPoly(degree) {
  let poly = [1];
  for (let i = 0; i < degree; i++) {
    const next = new Array(poly.length + 1).fill(0);
    const factor = GF_EXP[i];
    for (let j = 0; j < poly.length; j++) {
      next[j] ^= poly[j];
      next[j + 1] ^= gfMul(poly[j], factor);
    }
    poly = next;
  }
  return poly;
}

function rsComputeEcc(data, ecLen) {
  const gen = rsGeneratorPoly(ecLen);
  const res = new Uint8Array(ecLen);
  for (let i = 0; i < data.length; i++) {
    const factor = data[i] ^ res[0];
    res.copyWithin(0, 1);
    res[ecLen - 1] = 0;
    for (let j = 0; j < ecLen; j++) {
      res[j] ^= gfMul(gen[j + 1], factor);
    }
  }
  return res;
}

function chooseVersion(byteLen) {
  for (let v = 1; v <= 10; v++) {
    const [total, ecPerBlock, blocks] = VERSION_TABLE[v];
    const dataCap = total - ecPerBlock * blocks;
    const headerBytes = v <= 9 ? 2 : 3; // 4-bit mode + (8 or 16)-bit length + 4-bit terminator
    if (byteLen + headerBytes <= dataCap) return v;
  }
  throw new Error('QR payload too long');
}

function encodeDataCodewords(bytes, version) {
  const [total, ecPerBlock, blocks] = VERSION_TABLE[version];
  const dataCap = total - ecPerBlock * blocks;
  const bits = [];
  const pushBits = (val, len) => {
    for (let i = len - 1; i >= 0; i--) bits.push((val >>> i) & 1);
  };

  pushBits(0b0100, 4); // Byte mode
  pushBits(bytes.length, version <= 9 ? 8 : 16);
  for (let i = 0; i < bytes.length; i++) pushBits(bytes[i], 8);

  const maxBits = dataCap * 8;
  const termLen = Math.min(4, maxBits - bits.length);
  pushBits(0, termLen);
  while (bits.length % 8 !== 0) bits.push(0);

  const out = [];
  for (let i = 0; i < bits.length; i += 8) {
    let b = 0;
    for (let j = 0; j < 8; j++) b = (b << 1) | bits[i + j];
    out.push(b);
  }
  let padIdx = 0;
  while (out.length < dataCap) {
    out.push(padIdx % 2 === 0 ? 0xec : 0x11);
    padIdx++;
  }
  return new Uint8Array(out);
}

function interleaveCodewords(data, version) {
  const [total, ecPerBlock, numBlocks] = VERSION_TABLE[version];
  const dataCap = total - ecPerBlock * numBlocks;
  const shortLen = Math.floor(dataCap / numBlocks);
  const numLong = dataCap % numBlocks;
  const numShort = numBlocks - numLong;

  const dataBlocks = [];
  const ecBlocks = [];
  let offset = 0;
  for (let i = 0; i < numBlocks; i++) {
    const len = shortLen + (i >= numShort ? 1 : 0);
    const slice = data.subarray(offset, offset + len);
    offset += len;
    dataBlocks.push(slice);
    ecBlocks.push(rsComputeEcc(slice, ecPerBlock));
  }

  const result = [];
  const maxDataLen = shortLen + (numLong > 0 ? 1 : 0);
  for (let i = 0; i < maxDataLen; i++) {
    for (let b = 0; b < numBlocks; b++) {
      if (i < dataBlocks[b].length) result.push(dataBlocks[b][i]);
    }
  }
  for (let i = 0; i < ecPerBlock; i++) {
    for (let b = 0; b < numBlocks; b++) {
      result.push(ecBlocks[b][i]);
    }
  }
  return result;
}

function bchFormatBits(mask) {
  // ECC Level L = 01
  const data = (0b01 << 3) | mask;
  let rem = data;
  for (let i = 0; i < 10; i++) rem = (rem << 1) ^ ((rem >>> 9) * 0x537);
  return ((data << 10) | rem) ^ 0x5412;
}

function bchVersionBits(version) {
  let rem = version;
  for (let i = 0; i < 12; i++) rem = (rem << 1) ^ ((rem >>> 11) * 0x1f25);
  return (version << 12) | rem;
}

export function generateQrMatrix(text) {
  const bytes = new TextEncoder().encode(String(text));
  const version = chooseVersion(bytes.length);
  const size = version * 4 + 17;
  const codewords = interleaveCodewords(encodeDataCodewords(bytes, version), version);

  const grid = Array.from({ length: size }, () => new Int8Array(size)); // 0=unset, 1=dark, -1=light
  const isFunc = Array.from({ length: size }, () => new Uint8Array(size));

  const setFunc = (r, c, dark) => {
    if (r < 0 || r >= size || c < 0 || c >= size) return;
    grid[r][c] = dark ? 1 : -1;
    isFunc[r][c] = 1;
  };

  // Finder patterns + separators
  const drawFinder = (r0, c0) => {
    for (let dr = -1; dr <= 7; dr++) {
      for (let dc = -1; dc <= 7; dc++) {
        const r = r0 + dr;
        const c = c0 + dc;
        if (r < 0 || r >= size || c < 0 || c >= size) continue;
        const dist = Math.max(Math.abs(dr - 3), Math.abs(dc - 3));
        setFunc(r, c, dist !== 2 && dist !== 4);
      }
    }
  };
  drawFinder(0, 0);
  drawFinder(0, size - 7);
  drawFinder(size - 7, 0);

  // Timing patterns
  for (let i = 8; i < size - 8; i++) {
    setFunc(6, i, i % 2 === 0);
    setFunc(i, 6, i % 2 === 0);
  }

  // Alignment patterns
  const alignCoords = VERSION_TABLE[version][3];
  for (const r0 of alignCoords) {
    for (const c0 of alignCoords) {
      if (isFunc[r0][c0]) continue;
      for (let dr = -2; dr <= 2; dr++) {
        for (let dc = -2; dc <= 2; dc++) {
          const dist = Math.max(Math.abs(dr), Math.abs(dc));
          setFunc(r0 + dr, c0 + dc, dist !== 1);
        }
      }
    }
  }

  // Reserve format info + dark module
  setFunc(size - 8, 8, true);
  for (let i = 0; i <= 8; i++) {
    if (i !== 6) {
      setFunc(8, i, false);
      setFunc(i, 8, false);
    }
  }
  for (let i = 0; i < 8; i++) setFunc(8, size - 1 - i, false);
  for (let i = 0; i < 7; i++) setFunc(size - 1 - i, 8, false);

  // Version info (v >= 7)
  if (version >= 7) {
    const vBits = bchVersionBits(version);
    for (let i = 0; i < 18; i++) {
      const bit = ((vBits >>> i) & 1) === 1;
      const a = size - 11 + (i % 3);
      const b = Math.floor(i / 3);
      setFunc(a, b, bit);
      setFunc(b, a, bit);
    }
  }

  // Place data bits in zigzag
  const bitStream = [];
  for (const cw of codewords) {
    for (let i = 7; i >= 0; i--) bitStream.push((cw >>> i) & 1);
  }
  let bitIdx = 0;
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let vert = 0; vert < size; vert++) {
      for (let j = 0; j < 2; j++) {
        const c = right - j;
        const upward = ((right + 1) & 2) === 0;
        const r = upward ? size - 1 - vert : vert;
        if (!isFunc[r][c]) {
          const dark = bitIdx < bitStream.length && bitStream[bitIdx] === 1;
          grid[r][c] = dark ? 1 : -1;
          bitIdx++;
        }
      }
    }
  }

  // Apply Mask 0 ((r + c) % 2 === 0) — simple, crisp, high-scannability
  const mask = 0;
  for (let r = 0; r < size; r++) {
    for (let c = 0; c < size; c++) {
      if (!isFunc[r][c] && ((r + c) % 2 === 0)) {
        grid[r][c] = -grid[r][c];
      }
    }
  }

  // Write format info (ISO/IEC 18004: bit 14 is MSB, bit 0 is LSB)
  const fBits = bchFormatBits(mask);
  const fBit = (bitPos) => ((fBits >>> bitPos) & 1) === 1;
  // Top-left: row 8 left-to-right (bits 14..7), then col 8 bottom-to-top (bits 6..0)
  for (let i = 0; i <= 5; i++) setFunc(8, i, fBit(14 - i));
  setFunc(8, 7, fBit(8));
  setFunc(8, 8, fBit(7));
  setFunc(7, 8, fBit(6));
  for (let i = 0; i <= 5; i++) setFunc(5 - i, 8, fBit(5 - i));
  // Bottom-left col 8 bottom-to-top (bits 14..8) & top-right row 8 left-to-right (bits 7..0)
  for (let i = 0; i <= 6; i++) setFunc(size - 1 - i, 8, fBit(14 - i));
  for (let i = 0; i <= 7; i++) setFunc(8, size - 8 + i, fBit(7 - i));

  return grid.map((row) => Array.from(row, (v) => v === 1));
}

export function renderQrToCanvas(canvas, text, { size = 240, quietZone = 4 } = {}) {
  const matrix = generateQrMatrix(text);
  const count = matrix.length;
  const totalModules = count + quietZone * 2;
  const scale = Math.max(2, Math.floor(size / totalModules));
  const actualSize = totalModules * scale;

  canvas.width = actualSize;
  canvas.height = actualSize;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, actualSize, actualSize);
  ctx.fillStyle = '#090B10';

  for (let r = 0; r < count; r++) {
    for (let c = 0; c < count; c++) {
      if (matrix[r][c]) {
        ctx.fillRect((c + quietZone) * scale, (r + quietZone) * scale, scale, scale);
      }
    }
  }
}
