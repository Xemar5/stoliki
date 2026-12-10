// Vector illustrations. Card art is drawn as light glyphs so it sits on the faction colour;
// resource art is drawn in each resource's own colour.
import type { Rarity } from './content';
import { C, P, type Draw, type Pt, circlePts, ellipsePts, flamePts, gearPts, mix, polyPts, roundRectPts, workerPts } from './kit';

const W = '#FFFFFF', S = 'rgba(255, 255, 255, 0.55)', D = 'rgba(10, 30, 32, 0.45)';

/** Lightning bolt inside a w × h box at (x, y). */
export function boltPts(x: number, y: number, w: number, h: number): Pt[] {
  const p = (px: number, py: number) => P(x + px * w, y + py * h);
  return [p(0.62, 0), p(0.08, 0.58), p(0.44, 0.58), p(0.34, 1), p(0.92, 0.38), p(0.56, 0.38), p(0.74, 0)];
}
/** Points along an arc (degrees, 0 = right, clockwise). */
function arcPts(cx: number, cy: number, r: number, from: number, to: number, steps = 6): Pt[] {
  return Array.from({ length: steps + 1 }, (_, i) => {
    const a = (from + (to - from) * i / steps) * Math.PI / 180;
    return P(cx + Math.cos(a) * r, cy + Math.sin(a) * r);
  });
}
/** Radiation trefoil: three blades and a hub. */
export function trefoil(d: Draw, cx: number, cy: number, r: number, color: string) {
  for (const start of [-120, 0, 120]) {
    const a0 = start - 30 - 90, a1 = start + 30 - 90;
    d.path([...arcPts(cx, cy, r * 0.3, a0, a1, 3), ...arcPts(cx, cy, r, a1, a0, 6)], color, { name: 'Blade' });
  }
  d.ell(cx - r * 0.18, cy - r * 0.18, r * 0.36, r * 0.36, color, { name: 'Hub' });
}

/**
 * The Boilerwrights' glyph in an s × s box at (x, y): a riveted boiler drum with a pressure gauge on top and a flame
 * beneath, in fill, with seams, rivets and the gauge needle in dark.
 */
export function boiler(d: Draw, x: number, y: number, s: number, fill: string, dark: string) {
  const at = (px: number, py: number) => P(x + px * s, y + py * s), min1 = (v: number) => Math.max(1, v);
  d.ell(x + 0.34 * s, y, 0.32 * s, 0.32 * s, fill, { name: 'Gauge' });
  d.line([at(0.5, 0.16), at(0.6, 0.07)], dark, 0.05 * s, { name: 'Needle' });
  d.rect(x + 0.45 * s, y + 0.3 * s, min1(0.1 * s), min1(0.07 * s), fill, { name: 'Neck' });
  d.rect(x + 0.08 * s, y + 0.36 * s, 0.84 * s, 0.38 * s, fill, { name: 'Drum', radius: 0.13 * s });
  for (const px of [0.34, 0.66]) d.rect(x + (px - 0.02) * s, y + 0.36 * s, min1(0.04 * s), 0.38 * s, dark, { name: 'Seam' });
  for (const px of [0.2, 0.5, 0.8]) d.ell(x + (px - 0.035) * s, y + 0.43 * s, min1(0.07 * s), min1(0.07 * s), dark, { name: 'Rivet' });
  d.path(flamePts(x + 0.5 * s, y + 0.76 * s, 0.3 * s, 0.24 * s), fill, { name: 'Flame' });
}

/**
 * The Technocracy's glyph in an s × s box at (x, y): a cog in fill with a lightning bolt through its hub in dark.
 */
export function cogBolt(d: Draw, x: number, y: number, s: number, fill: string, dark: string) {
  d.path(gearPts(x + s / 2, y + s / 2, s * 0.5, s * 0.38, 8, 0.45), fill, { name: 'Cog' });
  d.ell(x + 0.24 * s, y + 0.24 * s, 0.52 * s, 0.52 * s, dark, { name: 'Hub' });
  d.path(boltPts(x + 0.3 * s, y + 0.2 * s, 0.4 * s, 0.6 * s), fill, { name: 'Bolt' });
}

/** A faction's glyph (footers, markers, the icons' faction mark) in an s × s box at (x, y). */
export function factionGlyph(key: string, d: Draw, x: number, y: number, s: number, fill: string, dark: string) {
  if (key === 'technocracy') cogBolt(d, x, y, s, fill, dark);
  else boiler(d, x, y, s, fill, dark);
}

/**
 * The Electric Current token's notch on a 100 × 100 face: a round bite out of the middle of its right side, the size of a
 * player marker with some room, so about a third of a marker sits in it.
 */
export const NOTCH = { x: 107, y: 50, r: 26 };
type Circle = { x: number; y: number; r: number };

/** The angle (degrees, 0 = right, clockwise) of a point seen from a circle's centre. */
const angleOf = (c: Circle, p: { x: number; y: number }) => Math.atan2(p.y - c.y, p.x - c.x) * 180 / Math.PI;
/** Points along the circle's shorter arc from a to b. */
function shortArc(c: Circle, a: Pt, b: Pt, steps = 8): Pt[] {
  const from = angleOf(c, a);
  let to = angleOf(c, b);
  while (to - from > 180) to -= 360;
  while (from - to > 180) to += 360;
  return arcPts(c.x, c.y, c.r, from, to, steps);
}

/**
 * The Electric Current token's outline: the rectangular token every resource has, with the notch carved out of its right
 * side (the notch only meets the straight part of that side).
 */
export function currentPts(x = 1.5, y = 1.5, size = 97, radius = 12): Pt[] {
  const square = roundRectPts(x, y, size, size, radius), edge = x + size, c = NOTCH;
  const dy = Math.sqrt(c.r * c.r - (c.x - edge) ** 2);
  return [...square.slice(0, 3), ...shortArc(c, P(edge, c.y - dy), P(edge, c.y + dy), 12), ...square.slice(3)];
}

/**
 * A polygon outline drawn `width` wide, as one filled shape with a circle carved out of it (the circle must cut the
 * outline once, across its width). Outlines are filled rather than stroked so the cut follows the circle.
 */
export function carvedOutlinePts(points: Pt[], width: number, cut: Circle): Pt[] {
  const cx = points.reduce((sum, p) => sum + p.x, 0) / points.length, cy = points.reduce((sum, p) => sum + p.y, 0) / points.length;
  // Each side moves by half the width: a regular polygon's corners move by that over cos(half its corner turn).
  const corner = Math.cos(Math.PI / points.length), grow = (by: number) => points.map(p => {
    const d = Math.hypot(p.x - cx, p.y - cy);
    return P(cx + (p.x - cx) * (d + by / corner) / d, cy + (p.y - cy) * (d + by / corner) / d);
  });
  const outer = outside(grow(width / 2), cut), inner = outside(grow(-width / 2), cut);
  // Around the outer edge to where the circle starts, across the cut, back round the inner edge, and across again.
  return [...outer, ...shortArc(cut, outer[outer.length - 1], inner[inner.length - 1]).slice(1, -1),
    ...[...inner].reverse(), ...shortArc(cut, inner[0], outer[0]).slice(1, -1)];
}
/** A closed polygon's points outside a circle, from where it leaves the circle round to where it enters it. */
function outside(points: Pt[], c: Circle): Pt[] {
  const inside = (x: number, y: number) => (x - c.x) ** 2 + (y - c.y) ** 2 < c.r * c.r;
  const run: { p: Pt; kind: 'corner' | 'in' | 'out' }[] = [];
  points.forEach((p, i) => {
    const q = points[(i + 1) % points.length], dx = q.x - p.x, dy = q.y - p.y;
    if (!inside(p.x, p.y)) run.push({ p, kind: 'corner' });
    // Where the side crosses the circle: |p + t(q - p) - c|² = r².
    const a = dx * dx + dy * dy, b = 2 * (dx * (p.x - c.x) + dy * (p.y - c.y)), k = (p.x - c.x) ** 2 + (p.y - c.y) ** 2 - c.r * c.r;
    const disc = b * b - 4 * a * k;
    if (disc <= 0) return;
    for (const t of [(-b - Math.sqrt(disc)) / (2 * a), (-b + Math.sqrt(disc)) / (2 * a)]) {
      if (t <= 0 || t >= 1) continue;
      const after = t + 1e-6;
      run.push({ p: P(p.x + dx * t, p.y + dy * t), kind: inside(p.x + dx * after, p.y + dy * after) ? 'in' : 'out' });
    }
  });
  const start = run.findIndex(item => item.kind === 'out');
  if (start < 0 || run.filter(item => item.kind !== 'corner').length !== 2) throw new Error('The circle must cut the outline once.');
  return [...run.slice(start), ...run.slice(0, start)].map(item => item.p);
}

/** Card illustrations on a 100 × 100 canvas. */
export const ART: Record<string, (d: Draw) => void> = {
  emblemTechnocracy: d => {
    // A cog with a bolt through it, in a ring: the Technocracy powers its machines and upgrades them.
    d.ring(50, 50, 40, W, 7);
    cogBolt(d, 22, 22, 56, W, D);
  },
  circuitBoard: d => {
    d.rect(14, 18, 72, 64, W, { radius: 6 });
    for (const [x1, y1, x2, y2] of [[24, 30, 50, 30], [50, 30, 50, 52], [24, 70, 44, 70], [44, 70, 60, 54], [76, 28, 76, 72]]) d.line([P(x1, y1), P(x2, y2)], D, 4);
    for (const [x, y] of [[24, 30], [50, 52], [24, 70], [60, 54], [76, 28], [76, 72]]) d.ell(x - 4, y - 4, 8, 8, D);
    d.rect(56, 34, 14, 14, D, { radius: 2 });
  },
  pylon: d => {
    d.path([P(50, 4), P(70, 96), P(58, 96), P(50, 50), P(42, 96), P(30, 96)], W);
    d.rect(20, 24, 60, 7, W, { radius: 3 }); d.rect(28, 42, 44, 6, W, { radius: 3 });
    for (const x of [20, 80]) d.ell(x - 5, 30, 10, 12, S);
  },
  battery: d => {
    d.rect(42, 8, 16, 10, W, { radius: 3 }); d.rect(26, 16, 48, 78, W, { radius: 10 });
    d.path(boltPts(36, 32, 28, 46), D);
  },
  crate: d => {
    d.rect(10, 34, 80, 56, W, { radius: 6 }); d.rect(10, 34, 80, 12, S, { radius: 6 });
    d.line([P(18, 54), P(82, 82)], D, 5); d.line([P(82, 54), P(18, 82)], D, 5);
    d.path(gearPts(50, 18, 15, 11, 7, 0.45), W);
  },
  wrench: d => {
    d.path([P(28, 86), P(16, 74), P(56, 34), P(68, 46)], W);
    d.path([...ellipsePts(70, 30, 22, 22)], W);
    d.path([P(70, 14), P(86, 30), P(78, 38), P(62, 22)], D);
    d.ell(14, 72, 14, 14, D);
  },
  anvil: d => {
    d.path([P(8, 34), P(78, 34), P(94, 26), P(92, 40), P(72, 52), P(64, 66), P(36, 66), P(30, 52), P(12, 48)], W);
    d.rect(26, 72, 48, 10, W, { radius: 3 }); d.rect(36, 64, 28, 10, W);
    d.star(60, 4, 20, 20, 4, 0.3, S);
  },
  emblem: d => {
    // A boiler inside a ring: the Boilerwrights burn fuel under it and harness the steam it makes.
    d.ring(50, 50, 40, W, 7);
    boiler(d, 24, 20, 52, W, D);
  },
  factory: d => {
    d.ell(70, 0, 16, 16, S); d.ell(80, 8, 12, 12, S);
    d.path([P(6, 92), P(6, 52), P(28, 38), P(28, 52), P(50, 38), P(50, 52), P(72, 38), P(72, 92)], W);
    d.rect(76, 20, 14, 72, W);
    d.rect(14, 64, 10, 10, D); d.rect(32, 64, 10, 10, D); d.rect(50, 64, 10, 10, D);
  },
  bolt: d => { d.path(boltPts(18, 4, 64, 92), W); d.star(4, 14, 18, 18, 4, 0.3, S); d.star(80, 70, 14, 14, 4, 0.3, S); },
  flame: d => { d.path(flamePts(50, 4, 66, 92), W); d.path(flamePts(50, 46, 28, 46), D); },
  bulb: d => {
    for (const [x, y, w, h] of [[46, 0, 8, 12], [12, 16, 10, 8], [78, 16, 10, 8], [2, 42, 12, 8], [86, 42, 12, 8]]) d.rect(x, y, w, h, S, { radius: 4 });
    d.ell(24, 14, 52, 52, W);
    d.rect(36, 58, 28, 14, W);
    d.line([P(40, 52), P(44, 38), P(50, 48), P(56, 38), P(60, 52)], D, 4);
    d.rect(36, 74, 28, 7, W, { radius: 3 }); d.rect(38, 83, 24, 7, W, { radius: 3 }); d.rect(43, 92, 14, 7, S, { radius: 3 });
  },
  gear: d => { d.path(gearPts(50, 50, 46, 37, 10, 0.42), W); d.ell(32, 32, 36, 36, D); d.ell(42, 42, 16, 16, W); },
  steamMachine: d => {
    d.ell(56, 0, 20, 20, S); d.ell(70, 6, 16, 16, S);
    d.rect(62, 16, 10, 22, W);
    d.rect(6, 34, 66, 44, W, { radius: 20 }); d.rect(6, 52, 66, 5, D);
    d.ring(84, 62, 12, W, 5); d.line([P(72, 62), P(84, 62)], W, 4);
    d.rect(2, 82, 96, 10, S, { radius: 3 });
  },
  oilBurner: d => {
    d.rect(8, 34, 40, 58, W, { radius: 6 }); d.rect(8, 48, 40, 5, D); d.rect(8, 72, 40, 5, D);
    d.path(flamePts(74, 22, 34, 58), W); d.path(flamePts(74, 50, 14, 28), D);
    d.rect(56, 82, 38, 10, S, { radius: 3 });
  },
  solarPanel: d => {
    d.star(58, 0, 40, 40, 10, 0.62, S); d.ell(66, 8, 24, 24, W);
    const panel = [P(6, 54), P(64, 42), P(84, 76), P(22, 90)];
    d.path(panel, W);
    d.line([P(25, 50), P(41, 86)], D, 2.5); d.line([P(45, 46), P(62, 81)], D, 2.5);
    d.line([P(14, 72), P(74, 59)], D, 2.5);
  },
  compressor: d => {
    d.rect(30, 8, 40, 84, W, { radius: 10 }); d.path(boltPts(38, 26, 24, 46), D);
    d.path([P(4, 38), P(22, 50), P(4, 62)], S); d.path([P(96, 38), P(78, 50), P(96, 62)], S);
    d.rect(24, 4, 52, 8, S, { radius: 3 }); d.rect(24, 88, 52, 8, S, { radius: 3 });
  },
  wires: d => {
    d.line([C(4, 70, 0, 0, 14, -30), C(36, 40, -14, 0, 14, 0), C(58, 64, -10, 20, 12, 20), C(76, 44, -6, 12, 0, 0)], S, 6);
    d.rect(68, 22, 22, 26, W, { radius: 5 }); d.rect(71, 8, 5, 16, W); d.rect(82, 8, 5, 16, W);
    d.rect(74, 48, 10, 8, W);
    d.line([C(4, 84, 0, 0, 20, -10), C(48, 80, -16, 6, 0, 0)], W, 6);
  },
  accumulator: d => {
    for (const x of [6, 36, 66]) {
      d.rect(x + 8, 18, 12, 8, S, { radius: 2 });
      d.rect(x, 24, 28, 66, W, { radius: 6 });
      d.rect(x + 5, 58, 18, 26, D, { radius: 3 });
    }
    d.path(boltPts(40, 30, 20, 26), D);
  },
  refuel: d => {
    d.rect(10, 18, 44, 74, W, { radius: 8 }); d.rect(18, 28, 28, 18, D, { radius: 3 });
    d.rect(4, 88, 56, 8, S, { radius: 3 });
    d.line([P(54, 34), C(80, 40, 0, -10, 0, 20), P(80, 72)], S, 5);
    d.path([P(70, 66), P(92, 66), P(92, 74), P(78, 74), P(74, 84), P(68, 84)], W);
  },
  nuclearPlant: d => {
    d.ell(18, 2, 22, 22, S); d.ell(30, 8, 18, 18, S);
    d.path([P(10, 92), C(18, 60, 4, 14, -4, -14), P(14, 24), P(48, 24), C(44, 60, 4, -14, -4, 14), P(52, 92)], W);
    d.rect(58, 52, 36, 40, W, { radius: 4 }); d.ell(64, 36, 24, 24, W);
    trefoil(d, 76, 72, 12, D);
  },
  atom: d => {
    for (const rot of [0, 60, -60]) d.path(ellipsePts(50, 50, 46, 16, rot), 'transparent', { stroke: rot ? S : W, sw: 4.5 });
    d.ell(38, 38, 24, 24, W); d.ell(88, 44, 10, 10, W);
  },
  burnScraps: d => {
    d.path(flamePts(34, 8, 40, 62), S); d.path(flamePts(62, 2, 46, 70), W); d.path(flamePts(60, 36, 18, 34), D);
    d.path(gearPts(26, 74, 20, 15, 7, 0.45), W); d.ell(20, 68, 12, 12, D);
    d.path([P(42, 92), P(52, 70), P(98, 72), P(92, 92)], W); d.rect(60, 78, 8, 8, D, { radius: 4 });
  },
  turbine: d => {
    d.ring(50, 50, 42, S, 6);
    for (let i = 0; i < 6; i++) {
      const f = d.frame(0, 0, 100, 100, { rotation: i * 60, name: `Blade ${i + 1}` });
      f.path([C(50, 50, 0, 0, 6, -14), C(56, 14, -2, -6, 12, 2), C(62, 46, 0, -10, 0, 0)], W);
    }
    d.ell(40, 40, 20, 20, W); d.ell(46, 46, 8, 8, D);
  },
  shift: d => {
    const f = d.frame(0, 0, 100, 100, { rotation: 35, name: 'Shovel' });
    f.rect(46, 6, 8, 54, W, { radius: 3 }); f.rect(38, 2, 24, 8, W, { radius: 4 });
    f.path([P(34, 58), P(66, 58), P(64, 86), C(50, 96, 8, 0, -8, 0), P(36, 86)], W);
    d.ell(56, 54, 42, 42, S); d.ell(60, 58, 34, 34, W);
    d.line([P(77, 75), P(77, 63)], D, 3.5); d.line([P(77, 75), P(86, 80)], D, 3.5);
  },
  accelerant: d => {
    d.path([P(10, 30), P(30, 18), P(66, 18), P(66, 92), P(10, 92)], W);
    d.rect(36, 8, 22, 12, S, { radius: 3 }); d.rect(16, 40, 44, 6, D); d.line([P(18, 52), P(58, 84)], D, 4); d.line([P(58, 52), P(18, 84)], D, 4);
    d.path(flamePts(84, 34, 22, 40), W); d.path(flamePts(84, 52, 9, 18), D);
  },
  blastFurnace: d => {
    d.rect(60, 2, 14, 26, S);
    d.path([P(20, 92), P(26, 30), P(74, 30), P(80, 92)], W); d.rect(18, 24, 64, 10, W, { radius: 3 });
    d.rect(36, 52, 28, 24, D, { radius: 12 }); d.path(flamePts(50, 54, 16, 20), W);
    d.path([P(80, 70), P(96, 76), P(96, 82), P(80, 80)], S); d.ell(88, 86, 10, 10, S);
  },
  reactor: d => {
    d.path([P(14, 92), P(14, 46), C(50, 10, -28, 0, 28, 0), P(86, 46), P(86, 92)], W);
    d.rect(6, 86, 88, 8, S, { radius: 3 });
    trefoil(d, 50, 58, 22, D);
  },
  plasmaTorch: d => {
    const f = d.frame(0, 0, 100, 100, { rotation: -40, name: 'Torch' });
    f.rect(42, 50, 16, 46, W, { radius: 5 }); f.rect(38, 42, 24, 12, W, { radius: 3 }); f.rect(45, 30, 10, 14, S, { radius: 2 });
    d.star(4, 2, 44, 44, 8, 0.32, W); d.star(16, 14, 20, 20, 8, 0.32, D);
  },
  valve: d => {
    d.rect(4, 64, 92, 18, S, { radius: 6 }); d.rect(42, 46, 16, 22, W);
    d.ring(50, 32, 26, W, 7); d.rect(47, 6, 6, 52, W); d.rect(24, 29, 52, 6, W); d.ell(41, 23, 18, 18, W);
    d.ell(80, 82, 12, 12, S); d.ell(88, 90, 8, 8, S);
  },
  pumpjack: d => {
    d.path([P(30, 92), P(44, 42), P(56, 42), P(70, 92)], S);
    const beam = d.frame(0, 0, 100, 100, { rotation: -14, name: 'Beam' });
    beam.rect(8, 32, 84, 10, W, { radius: 4 }); beam.path([P(84, 22), C(98, 36, 0, -8, 0, 8), P(84, 52)], W);
    d.ell(43, 33, 14, 14, D); d.line([P(88, 54), P(88, 92)], W, 3.5);
    d.rect(2, 88, 96, 8, W, { radius: 3 }); d.ring(18, 70, 10, W, 4);
  },
  sun: d => { d.star(4, 4, 92, 92, 12, 0.62, S); d.ell(24, 24, 52, 52, W); d.ell(36, 36, 28, 28, D, { opacity: 0.35 }); },
  thermocouple: d => {
    d.rect(14, 8, 18, 64, W, { radius: 9 }); d.ell(8, 64, 30, 30, W); d.rect(19, 30, 8, 44, D, { radius: 4 }); d.ell(14, 70, 18, 18, D);
    d.line([P(38, 79), C(64, 60, -10, 14, 0, -16), P(66, 32)], S, 4);
    d.path(boltPts(56, 4, 40, 52), W);
  },
  freight: d => {
    // A goods wagon with a mixed load: a capsule, a tank and a battery.
    d.rect(12, 18, 20, 34, S, { radius: 8 }); d.rect(36, 24, 24, 28, S, { radius: 3 }); d.rect(64, 30, 24, 22, S, { radius: 4 });
    d.rect(6, 50, 88, 22, W, { radius: 4 }); d.rect(6, 58, 88, 4, D);
    d.ell(14, 64, 24, 24, W); d.ell(62, 64, 24, 24, W); d.ell(21, 71, 10, 10, D); d.ell(69, 71, 10, 10, D);
    d.rect(0, 90, 100, 6, S, { radius: 2 });
  },
  capacitor: d => {
    d.rect(22, 6, 56, 70, W, { radius: 12 }); d.rect(22, 18, 56, 6, D); d.rect(30, 30, 8, 36, D, { radius: 4 });
    d.rect(34, 76, 7, 20, S); d.rect(59, 76, 7, 20, S);
    d.rect(52, 38, 18, 4, D); d.rect(52, 52, 18, 4, D); d.rect(59, 31, 4, 18, D);
  },
  cogenerator: d => {
    d.path(gearPts(50, 50, 46, 37, 10, 0.42), W); d.ell(22, 22, 56, 56, D);
    d.path(flamePts(38, 30, 22, 40), W); d.path(boltPts(52, 30, 24, 42), W);
  },
  engineer: d => {
    d.path([P(10, 66), C(16, 26, 0, -8, 0, 0), C(50, 10, -22, 0, 22, 0), C(84, 26, 0, 0, 0, -8), P(90, 66)], W);
    d.rect(4, 62, 92, 12, W, { radius: 5 }); d.rect(44, 10, 12, 52, D, { radius: 4 });
    d.ell(30, 76, 40, 18, S);
  },
  teslaCoil: d => {
    d.ell(18, 6, 64, 22, W); d.ell(30, 10, 40, 12, D);
    for (let i = 0; i < 7; i++) d.rect(36, 30 + i * 8, 28, 5, i % 2 ? S : W, { radius: 2.5 });
    d.path([P(26, 88), P(74, 88), P(70, 96), P(30, 96)], W);
    d.line([P(18, 16), P(6, 6), P(12, 22), P(0, 14)], S, 2.5); d.line([P(82, 16), P(94, 6), P(88, 22), P(100, 14)], S, 2.5);
  },
  plasma: d => {
    d.ell(6, 6, 88, 88, S); d.ell(18, 18, 64, 64, W);
    d.line([C(30, 60, 0, 0, 0, -26), C(50, 34, -10, 0, 10, 0), C(70, 50, 0, -8, 0, 12)], D, 5);
    d.star(40, 40, 20, 20, 4, 0.3, D);
  },
  robot: d => {
    d.rect(48, 8, 4, 16, W); d.ell(43, 2, 14, 14, S);
    d.rect(10, 42, 9, 20, S, { radius: 3 }); d.rect(81, 42, 9, 20, S, { radius: 3 });
    d.rect(18, 24, 64, 54, W, { radius: 14 });
    d.ell(30, 40, 15, 15, D); d.ell(55, 40, 15, 15, D); d.rect(36, 63, 28, 6, D, { radius: 3 });
  },
  trophy: d => {
    d.ring(20, 30, 12, W, 6); d.ring(80, 30, 12, W, 6);
    d.path([C(22, 10, 0, 36, 0, 0), C(78, 10, 0, 0, 0, 36), C(50, 64, 22, 0, -22, 0)], W);
    d.rect(45, 60, 10, 18, W); d.rect(28, 78, 44, 12, W, { radius: 3 }); d.star(39, 18, 22, 22, 5, 0.45, D);
  },
  worker: d => { d.ell(36, 8, 28, 28, W); d.path(workerPts(18, 30, 64, 64), W); d.rect(40, 58, 20, 6, D, { radius: 3 }); },
};

/** Resource art inside a 100 × 100 token face (artwork stays within roughly 26..74). */
export const RESOURCE_ART: Record<string, (d: Draw, c: string, dark: string, light: string) => void> = {
  steam: (d, c, k, t) => {
    d.ell(52, 22, 16, 16, c, { opacity: 0.55 }); d.ell(60, 28, 12, 12, c, { opacity: 0.55 });
    d.rect(34, 34, 32, 42, c, { radius: 14 }); d.rect(34, 46, 32, 5, k); d.rect(34, 60, 32, 5, k); d.rect(43, 28, 14, 8, k, { radius: 2 });
    d.rect(40, 38, 6, 6, t, { radius: 3 });
  },
  oil: (d, c, k, t) => {
    d.rect(30, 32, 40, 44, c, { radius: 6 }); d.rect(30, 42, 40, 4, k); d.rect(30, 62, 40, 4, k); d.rect(54, 26, 10, 8, k, { radius: 2 });
    d.path([C(50, 48, -2, 2, 2, 2), C(56, 56, 0, 0, 0, 4), C(50, 61, 3, 0, -3, 0), C(44, 56, 0, 4, 0, 0)], t);
  },
  solar: (d, c, k, t) => {
    d.rect(44, 26, 12, 6, k, { radius: 2 }); d.rect(33, 30, 34, 46, c, { radius: 7 });
    d.star(38, 40, 24, 24, 8, 0.55, t); d.ell(44, 46, 12, 12, c);
  },
  compressed: (d, c, k, t) => {
    d.path([P(50, 24), P(73, 37), P(50, 50), P(27, 37)], t);
    d.path([P(27, 37), P(50, 50), P(50, 76), P(27, 63)], c);
    d.path([P(73, 37), P(73, 63), P(50, 76), P(50, 50)], k);
    d.path(boltPts(31, 46, 15, 24), t);
  },
  circuit: (d, c, k, t) => {
    d.rect(28, 28, 44, 44, c, { radius: 4 });
    for (const [x1, y1, x2, y2] of [[34, 36, 50, 36], [50, 36, 50, 50], [34, 64, 46, 64], [46, 64, 58, 52], [64, 34, 64, 66]]) d.line([P(x1, y1), P(x2, y2)], t, 3);
    for (const [x, y] of [[34, 36], [50, 50], [34, 64], [58, 52], [64, 34], [64, 66]]) d.ell(x - 3, y - 3, 6, 6, k);
  },
  metal: (d, c, k, t) => {
    // A hex nut.
    d.path(polyPts(50, 50, 24, 6, 0), c);
    d.ell(38, 38, 24, 24, t); d.ring(50, 50, 12, k, 3);
  },
  current: (d, c, _k, t) => {
    d.path(boltPts(30, 26, 34, 48), c);
    d.path(boltPts(36, 34, 20, 30), t);
  },
  rareresource: (d, c, k, t) => {
    // A cut crystal.
    d.path([P(50, 24), P(70, 42), P(50, 76), P(30, 42)], c);
    d.path([P(50, 24), P(58, 42), P(50, 76), P(42, 42)], t, { opacity: 0.6 });
    d.line([P(30, 42), P(70, 42)], k, 2);
  },
  nuclear: (d, c, k, t) => {
    d.rect(37, 24, 26, 52, c, { radius: 13 }); d.rect(37, 30, 26, 4, k); d.rect(37, 66, 26, 4, k);
    trefoil(d, 50, 50, 11, t);
  },
};

/** The rarity outline in a 100 × 100 box: circle, hexagon, sawblade. */
export function rarityShape(rarity: Rarity, cx = 50, cy = 50, r = 44): Pt[] {
  if (rarity === 'common') return circlePts(cx, cy, r);
  if (rarity === 'uncommon') return polyPts(cx, cy, r * 1.04, 6);
  return sawPts(cx, cy, r * 1.06, r * 0.86, 12);
}
export function rarityOutline(d: Draw, rarity: Rarity, color: string, width = 6.5, props: Record<string, unknown> = {}) {
  return d.path(rarityShape(rarity), 'transparent', { stroke: color, sw: width, name: `${rarity} outline`, ...props });
}
/** A circular sawblade: each tooth rises steeply and slopes back down. */
export function sawPts(cx: number, cy: number, outer: number, inner: number, teeth: number): Pt[] {
  const pts: Pt[] = [];
  for (let i = 0; i < teeth; i++) {
    const a = -Math.PI / 2 + i * Math.PI * 2 / teeth, b = a + Math.PI * 2 / teeth * 0.18;
    pts.push(P(cx + Math.cos(a) * inner, cy + Math.sin(a) * inner), P(cx + Math.cos(b) * outer, cy + Math.sin(b) * outer));
  }
  return pts;
}
export { roundRectPts };
export const shade = (c: string) => mix(c, '#101018', 0.4);
export const tint = (c: string) => mix(c, '#FFFFFF', 0.86);
