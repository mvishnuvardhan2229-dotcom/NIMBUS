import assert from 'node:assert/strict';
import test from 'node:test';
import { buildJoinLink } from './match-rules';
import { generateQrMatrix } from './qr-code';

// Independent ISO/IEC 18004 QR decoder (ECC Level M, Byte mode, Versions 1-12)
// Used strictly to programmatically verify that generated QR matrices decode back to the exact URL.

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

function gfMul(a: number, b: number): number {
  if (a === 0 || b === 0) return 0;
  return GF_EXP[GF_LOG[a] + GF_LOG[b]];
}

function rsSyndromeZero(codewords: Uint8Array, ecCount: number): boolean {
  for (let i = 0; i < ecCount; i++) {
    let acc = 0;
    const root = GF_EXP[i];
    for (let j = 0; j < codewords.length; j++) {
      acc = gfMul(acc, root) ^ codewords[j];
    }
    if (acc !== 0) return false;
  }
  return true;
}

const DECODER_SPECS: Record<
  number,
  {
    ecPerBlock: number;
    blocks: readonly { count: number; dataCodewords: number }[];
    alignment: readonly number[];
  }
> = {
  1: { ecPerBlock: 10, blocks: [{ count: 1, dataCodewords: 16 }], alignment: [] },
  2: { ecPerBlock: 16, blocks: [{ count: 1, dataCodewords: 28 }], alignment: [6, 18] },
  3: { ecPerBlock: 26, blocks: [{ count: 1, dataCodewords: 44 }], alignment: [6, 22] },
  4: { ecPerBlock: 18, blocks: [{ count: 2, dataCodewords: 32 }], alignment: [6, 26] },
  5: { ecPerBlock: 24, blocks: [{ count: 2, dataCodewords: 43 }], alignment: [6, 30] },
  6: { ecPerBlock: 16, blocks: [{ count: 4, dataCodewords: 27 }], alignment: [6, 34] },
  7: { ecPerBlock: 18, blocks: [{ count: 4, dataCodewords: 31 }], alignment: [6, 22, 38] },
  8: {
    ecPerBlock: 22,
    blocks: [
      { count: 2, dataCodewords: 38 },
      { count: 2, dataCodewords: 39 },
    ],
    alignment: [6, 24, 42],
  },
  9: {
    ecPerBlock: 22,
    blocks: [
      { count: 3, dataCodewords: 36 },
      { count: 2, dataCodewords: 37 },
    ],
    alignment: [6, 26, 46],
  },
  10: {
    ecPerBlock: 26,
    blocks: [
      { count: 4, dataCodewords: 43 },
      { count: 1, dataCodewords: 44 },
    ],
    alignment: [6, 28, 50],
  },
  11: {
    ecPerBlock: 30,
    blocks: [
      { count: 1, dataCodewords: 50 },
      { count: 4, dataCodewords: 51 },
    ],
    alignment: [6, 30, 54],
  },
  12: {
    ecPerBlock: 22,
    blocks: [
      { count: 6, dataCodewords: 36 },
      { count: 2, dataCodewords: 37 },
    ],
    alignment: [6, 32, 58],
  },
};

function decodeQrMatrixStrict(matrix: boolean[][]): {
  version: number;
  eccLevelBits: number;
  maskId: number;
  payload: string;
} {
  const size = matrix.length;
  assert.equal((size - 17) % 4, 0, 'Matrix size must match ISO/IEC 18004 4V+17');
  const version = (size - 17) / 4;
  const spec = DECODER_SPECS[version];
  assert.ok(spec, `Unsupported version ${version}`);

  // Verify mandatory dark module at (size - 8, 8)
  assert.equal(matrix[size - 8][8], true, 'Mandatory dark module at (size-8, 8) must be dark');

  // Read Copy 1 format info (MSB at (8,0) -> LSB at (0,8))
  let fmt1 = 0;
  const coords1: [number, number][] = [
    [8, 0],
    [8, 1],
    [8, 2],
    [8, 3],
    [8, 4],
    [8, 5],
    [8, 7],
    [8, 8],
    [7, 8],
    [5, 8],
    [4, 8],
    [3, 8],
    [2, 8],
    [1, 8],
    [0, 8],
  ];
  for (const [r, c] of coords1) {
    fmt1 = (fmt1 << 1) | (matrix[r][c] ? 1 : 0);
  }

  // Read Copy 2 format info (MSB at (size-1, 8) .. (size-7, 8), then (8, size-8) .. (8, size-1))
  let fmt2 = 0;
  for (let i = 0; i < 7; i++) {
    fmt2 = (fmt2 << 1) | (matrix[size - 1 - i][8] ? 1 : 0);
  }
  for (let i = 0; i < 8; i++) {
    fmt2 = (fmt2 << 1) | (matrix[8][size - 8 + i] ? 1 : 0);
  }
  assert.equal(fmt1, fmt2, 'Both format information copies must match bit-for-bit');

  const unmaskedFmt = fmt1 ^ 0x5412;
  // Verify BCH(15, 5) remainder == 0
  let rem = unmaskedFmt;
  for (let i = 14; i >= 10; i--) {
    if ((rem >> i) & 1) rem ^= 0x537 << (i - 10);
  }
  assert.equal(rem, 0, 'Format information BCH(15,5) check failed');

  const eccLevelBits = (unmaskedFmt >> 13) & 0b11;
  const maskId = (unmaskedFmt >> 10) & 0b111;
  assert.equal(eccLevelBits, 0b00, 'Expected ECC Level M (00)');

  // Verify Version Information for V >= 7
  if (version >= 7) {
    let v1 = 0;
    let v2 = 0;
    for (let i = 17; i >= 0; i--) {
      const a = Math.floor(i / 3);
      const b = size - 11 + (i % 3);
      v1 = (v1 << 1) | (matrix[a][b] ? 1 : 0);
      v2 = (v2 << 1) | (matrix[b][a] ? 1 : 0);
    }
    assert.equal(v1, v2, 'Both version info blocks must match');
    assert.equal(v1 >> 12, version, 'Version info must encode the exact version number');
  }

  // Reconstruct reserved function map
  const reserved: boolean[][] = Array.from({ length: size }, () => Array<boolean>(size).fill(false));
  const mark = (r: number, c: number) => {
    if (r >= 0 && c >= 0 && r < size && c < size) reserved[r][c] = true;
  };
  const markFinder = (top: number, left: number) => {
    for (let dr = -1; dr <= 7; dr++) {
      for (let dc = -1; dc <= 7; dc++) mark(top + dr, left + dc);
    }
  };
  markFinder(0, 0);
  markFinder(0, size - 7);
  markFinder(size - 7, 0);
  for (let i = 8; i < size - 8; i++) {
    mark(6, i);
    mark(i, 6);
  }
  for (const r of spec.alignment) {
    for (const c of spec.alignment) {
      if (reserved[r][c]) continue;
      for (let dr = -2; dr <= 2; dr++) {
        for (let dc = -2; dc <= 2; dc++) mark(r + dr, c + dc);
      }
    }
  }
  for (let i = 0; i < 9; i++) {
    mark(8, i);
    mark(i, 8);
  }
  for (let i = 0; i < 8; i++) {
    mark(8, size - 1 - i);
    mark(size - 1 - i, 8);
  }
  mark(size - 8, 8);
  if (version >= 7) {
    for (let i = 0; i < 18; i++) {
      const a = Math.floor(i / 3);
      const b = size - 11 + (i % 3);
      mark(a, b);
      mark(b, a);
    }
  }

  const unmasked = (r: number, c: number): boolean => {
    let flip = false;
    switch (maskId) {
      case 0:
        flip = (r + c) % 2 === 0;
        break;
      case 1:
        flip = r % 2 === 0;
        break;
      case 2:
        flip = c % 3 === 0;
        break;
      case 3:
        flip = (r + c) % 3 === 0;
        break;
      case 4:
        flip = (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0;
        break;
      case 5:
        flip = ((r * c) % 2) + ((r * c) % 3) === 0;
        break;
      case 6:
        flip = (((r * c) % 2) + ((r * c) % 3)) % 2 === 0;
        break;
      case 7:
        flip = (((r + c) % 2) + ((r * c) % 3)) % 2 === 0;
        break;
    }
    return flip ? !matrix[r][c] : matrix[r][c];
  };

  // Read interleaved bits in zigzag order
  const rawBits: number[] = [];
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    const upward = ((right + 1) & 2) === 0;
    for (let vert = 0; vert < size; vert++) {
      const r = upward ? size - 1 - vert : vert;
      for (let j = 0; j < 2; j++) {
        const c = right - j;
        if (reserved[r][c]) continue;
        rawBits.push(unmasked(r, c) ? 1 : 0);
      }
    }
  }

  const totalBlocks = spec.blocks.reduce((acc, g) => acc + g.count, 0);
  const totalData = spec.blocks.reduce((acc, g) => acc + g.count * g.dataCodewords, 0);
  const totalCodewords = totalData + totalBlocks * spec.ecPerBlock;
  const interleaved = new Uint8Array(totalCodewords);
  for (let i = 0; i < totalCodewords; i++) {
    let b = 0;
    for (let j = 0; j < 8; j++) b = (b << 1) | rawBits[i * 8 + j];
    interleaved[i] = b;
  }

  // De-interleave data + EC blocks and check Reed-Solomon syndrome == 0 for every block
  const blockDataLens: number[] = [];
  for (const g of spec.blocks) {
    for (let i = 0; i < g.count; i++) blockDataLens.push(g.dataCodewords);
  }
  const blocksData = blockDataLens.map((len) => new Uint8Array(len));
  const blocksEc = blockDataLens.map(() => new Uint8Array(spec.ecPerBlock));

  let cursor = 0;
  const maxDataLen = Math.max(...blockDataLens);
  for (let i = 0; i < maxDataLen; i++) {
    for (let b = 0; b < blocksData.length; b++) {
      if (i < blocksData[b].length) blocksData[b][i] = interleaved[cursor++];
    }
  }
  for (let i = 0; i < spec.ecPerBlock; i++) {
    for (let b = 0; b < blocksEc.length; b++) {
      blocksEc[b][i] = interleaved[cursor++];
    }
  }

  const dataStream: number[] = [];
  for (let b = 0; b < blocksData.length; b++) {
    const fullBlock = new Uint8Array(blocksData[b].length + spec.ecPerBlock);
    fullBlock.set(blocksData[b], 0);
    fullBlock.set(blocksEc[b], blocksData[b].length);
    assert.equal(rsSyndromeZero(fullBlock, spec.ecPerBlock), true, `RS syndrome failed for block ${b}`);
    for (const byte of blocksData[b]) dataStream.push(byte);
  }

  // Parse Byte-mode segment
  const dataBits: number[] = [];
  for (const byte of dataStream) {
    for (let i = 7; i >= 0; i--) dataBits.push((byte >> i) & 1);
  }
  let pos = 0;
  const readBits = (n: number) => {
    let val = 0;
    for (let i = 0; i < n; i++) val = (val << 1) | dataBits[pos++];
    return val;
  };
  const mode = readBits(4);
  assert.equal(mode, 0b0100, 'Expected Byte mode (0100)');
  const countBits = version <= 9 ? 8 : 16;
  const byteLen = readBits(countBits);
  const out = new Uint8Array(byteLen);
  for (let i = 0; i < byteLen; i++) out[i] = readBits(8);

  return {
    version,
    eccLevelBits,
    maskId,
    payload: new TextDecoder().decode(out),
  };
}

test('QR code encodes genuine Live Quiz join URL and decodes back identically', () => {
  const url = buildJoinLink('https://aws-nimbus-quiz-game.pages.dev', 'm_quiz_live_2026_001', 'LIVE_QUIZ');
  assert.equal(url, 'https://aws-nimbus-quiz-game.pages.dev/play?matchId=m_quiz_live_2026_001');

  const matrix = generateQrMatrix(url);
  const decoded = decodeQrMatrixStrict(matrix);
  assert.equal(decoded.payload, url);
});

test('QR code encodes genuine Tug of War join URL preserving matchId and team entry', () => {
  const url = buildJoinLink('https://aws-nimbus-quiz-game.pages.dev', 'm_tug_arena_2026_009', 'TUG_OF_WAR');
  assert.equal(
    url,
    'https://aws-nimbus-quiz-game.pages.dev/play?matchId=m_tug_arena_2026_009&entry=team',
  );

  const matrix = generateQrMatrix(url);
  const decoded = decodeQrMatrixStrict(matrix);
  assert.equal(decoded.payload, url);
});

test('QR code handles short local URLs and long Version 7-10 URLs cleanly', () => {
  const urls = [
    'http://localhost:3000/play?matchId=m_01',
    'https://preview-branch.aws-nimbus-quiz-game.pages.dev/play?matchId=m_very_long_buildathon_championship_round_2026_00123456&entry=team',
    'https://preview-branch.aws-nimbus-quiz-game.pages.dev/play?matchId=m_ultra_long_identifier_for_version_10_testing_0000111122223333444455556666777788889999aaaabbbbccccddddeeeeffff&entry=team&source=projector_stage_main_auditorium',
  ];

  for (const url of urls) {
    const matrix = generateQrMatrix(url);
    const decoded = decodeQrMatrixStrict(matrix);
    assert.equal(decoded.payload, url);
  }
});
