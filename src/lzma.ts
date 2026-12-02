/**
 * A raw LZMA decoder (the algorithm of the LZMA SDK's reference decoder, LzmaSpec.cpp) for Unity asset bundles, whose
 * LZMA blocks are 5 property bytes followed by the compressed stream, with the unpacked size given by the bundle.
 */

const MOVE_BITS = 5, TOTAL = 1 << 11, TOP = 1 << 24;
const MATCH_MIN = 2, END_POS_MODEL = 14, FULL_DISTANCES = 128, ALIGN_BITS = 4, LEN_STATES = 4;

class RangeDecoder {
  range = 0xffffffff;
  code = 0;
  constructor(private input: Uint8Array, public pos: number) {
    if (input[this.pos++] !== 0) throw new Error('This LZMA data is damaged.');
    for (let i = 0; i < 4; i++) this.code = this.code * 256 + input[this.pos++];
    if (this.code === this.range) throw new Error('This LZMA data is damaged.');
  }
  private normalize() {
    if (this.range < TOP) { this.range *= 256; this.code = this.code * 256 + (this.input[this.pos++] ?? 0); }
  }
  bit(probs: Uint16Array, index: number): number {
    const p = probs[index], bound = (this.range >>> 11) * p;
    let bit: number;
    if (this.code < bound) { this.range = bound; probs[index] = p + ((TOTAL - p) >>> MOVE_BITS); bit = 0; }
    else { this.range -= bound; this.code -= bound; probs[index] = p - (p >>> MOVE_BITS); bit = 1; }
    this.normalize();
    return bit;
  }
  direct(count: number): number {
    let result = 0;
    for (let i = 0; i < count; i++) {
      this.range = Math.floor(this.range / 2);
      let bit = 0;
      if (this.code >= this.range) { this.code -= this.range; bit = 1; }
      this.normalize();
      result = result * 2 + bit;
    }
    return result;
  }
  tree(probs: Uint16Array, base: number, bits: number): number {
    let m = 1;
    for (let i = 0; i < bits; i++) m = (m << 1) + this.bit(probs, base + m);
    return m - (1 << bits);
  }
  reverse(probs: Uint16Array, base: number, bits: number): number {
    let m = 1, symbol = 0;
    for (let i = 0; i < bits; i++) { const bit = this.bit(probs, base + m); m = (m << 1) + bit; symbol |= bit << i; }
    return symbol;
  }
}

class LengthDecoder {
  choice = new Uint16Array(2).fill(TOTAL >>> 1);
  low = new Uint16Array(16 << 3).fill(TOTAL >>> 1);
  mid = new Uint16Array(16 << 3).fill(TOTAL >>> 1);
  high = new Uint16Array(256).fill(TOTAL >>> 1);
  decode(rc: RangeDecoder, posState: number): number {
    if (!rc.bit(this.choice, 0)) return rc.tree(this.low, posState << 3, 3);
    if (!rc.bit(this.choice, 1)) return 8 + rc.tree(this.mid, posState << 3, 3);
    return 16 + rc.tree(this.high, 0, 8);
  }
}

/** Decodes `size` bytes from raw LZMA data that starts with its 5 property bytes. */
export function lzmaDecode(input: Uint8Array, size: number): Uint8Array {
  if (input.length < 5) throw new Error('This LZMA data is too short.');
  let d = input[0];
  if (d >= 9 * 5 * 5) throw new Error('This LZMA data has unknown settings.');
  const lc = d % 9; d = Math.floor(d / 9);
  const lp = d % 5, pb = Math.floor(d / 5);
  const out = new Uint8Array(size);
  const half = TOTAL >>> 1;
  const literals = new Uint16Array(0x300 << (lc + lp)).fill(half);
  const isMatch = new Uint16Array(12 << 4).fill(half), isRep0Long = new Uint16Array(12 << 4).fill(half);
  const isRep = new Uint16Array(12).fill(half), isRepG0 = new Uint16Array(12).fill(half), isRepG1 = new Uint16Array(12).fill(half), isRepG2 = new Uint16Array(12).fill(half);
  const posSlots = new Uint16Array(LEN_STATES << 6).fill(half);
  const posDecoders = new Uint16Array(1 + FULL_DISTANCES - END_POS_MODEL).fill(half);
  const align = new Uint16Array(1 << ALIGN_BITS).fill(half);
  const lengths = new LengthDecoder(), repLengths = new LengthDecoder();
  const rc = new RangeDecoder(input, 5);
  let state = 0, rep0 = 0, rep1 = 0, rep2 = 0, rep3 = 0, pos = 0;
  const pbMask = (1 << pb) - 1, lpMask = (1 << lp) - 1;

  const distance = (length: number): number => {
    const lenState = Math.min(length, LEN_STATES - 1);
    const slot = rc.tree(posSlots, lenState << 6, 6);
    if (slot < 4) return slot;
    const directBits = (slot >>> 1) - 1;
    let dist = (2 | (slot & 1)) * 2 ** directBits;
    if (slot < END_POS_MODEL) dist += rc.reverse(posDecoders, dist - slot, directBits);
    else dist += rc.direct(directBits - ALIGN_BITS) * (1 << ALIGN_BITS) + rc.reverse(align, 0, ALIGN_BITS);
    return dist;
  };

  while (pos < size) {
    const posState = pos & pbMask;
    if (!rc.bit(isMatch, (state << 4) + posState)) {
      // A literal byte, coded by the byte before it (and, after a match, the byte at the last distance).
      const previous = pos > 0 ? out[pos - 1] : 0;
      const base = 0x300 * (((pos & lpMask) << lc) + (previous >>> (8 - lc)));
      let symbol = 1;
      if (state >= 7) {
        let matchByte = out[pos - rep0 - 1];
        do {
          const matchBit = (matchByte >>> 7) & 1;
          matchByte <<= 1;
          const bit = rc.bit(literals, base + ((1 + matchBit) << 8) + symbol);
          symbol = (symbol << 1) | bit;
          if (matchBit !== bit) break;
        } while (symbol < 0x100);
      }
      while (symbol < 0x100) symbol = (symbol << 1) | rc.bit(literals, base + symbol);
      out[pos++] = symbol - 0x100;
      state = state < 4 ? 0 : state < 10 ? state - 3 : state - 6;
      continue;
    }
    let length: number;
    if (rc.bit(isRep, state)) {
      if (pos === 0) throw new Error('This LZMA data is damaged.');
      if (!rc.bit(isRepG0, state)) {
        if (!rc.bit(isRep0Long, (state << 4) + posState)) {
          // A single byte at the last distance.
          state = state < 7 ? 9 : 11;
          out[pos] = out[pos - rep0 - 1]; pos++;
          continue;
        }
      } else {
        let dist: number;
        if (!rc.bit(isRepG1, state)) dist = rep1;
        else {
          if (!rc.bit(isRepG2, state)) dist = rep2;
          else { dist = rep3; rep3 = rep2; }
          rep2 = rep1;
        }
        rep1 = rep0; rep0 = dist;
      }
      length = repLengths.decode(rc, posState);
      state = state < 7 ? 8 : 11;
    } else {
      rep3 = rep2; rep2 = rep1; rep1 = rep0;
      length = lengths.decode(rc, posState);
      state = state < 7 ? 7 : 10;
      rep0 = distance(length);
      if (rep0 === 0xffffffff) break; // the end marker
      if (rep0 >= pos) throw new Error('This LZMA data is damaged.');
    }
    length += MATCH_MIN;
    for (let end = Math.min(size, pos + length); pos < end; pos++) out[pos] = out[pos - rep0 - 1];
  }
  return out;
}
