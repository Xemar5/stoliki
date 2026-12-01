/**
 * Geometry for 3D models that needs no renderer: an OBJ mesh's vertices, and the turns that show a Tabletop Simulator
 * object from above or below as it lay on the table. Pure, so the TTS import can size pieces before anything is drawn
 * (src/modelScene.ts draws them).
 *
 * Views use the viewer's axes: x to the right of the picture, y up it, z towards whoever looks (the camera looks down
 * -z). A view is a turn of the mesh's own (OBJ) coordinates into those axes, kept as a quaternion (x, y, z, w).
 */

export type Matrix3 = [number, number, number, number, number, number, number, number, number];
export type Quaternion = [number, number, number, number];

/** The vertices of an OBJ mesh (its `v x y z` lines), flat: x, y, z, x, y, z… */
export function objVertices(text: string): Float64Array {
  const values: number[] = [];
  for (const match of text.matchAll(/^[ \t]*v[ \t]+(\S+)[ \t]+(\S+)[ \t]+(\S+)/gm)) {
    const x = Number(match[1]), y = Number(match[2]), z = Number(match[3]);
    if (Number.isFinite(x) && Number.isFinite(y) && Number.isFinite(z)) values.push(x, y, z);
  }
  return Float64Array.from(values);
}

const multiply = (a: Matrix3, b: Matrix3): Matrix3 => [
  a[0] * b[0] + a[1] * b[3] + a[2] * b[6], a[0] * b[1] + a[1] * b[4] + a[2] * b[7], a[0] * b[2] + a[1] * b[5] + a[2] * b[8],
  a[3] * b[0] + a[4] * b[3] + a[5] * b[6], a[3] * b[1] + a[4] * b[4] + a[5] * b[7], a[3] * b[2] + a[4] * b[5] + a[5] * b[8],
  a[6] * b[0] + a[7] * b[3] + a[8] * b[6], a[6] * b[1] + a[7] * b[4] + a[8] * b[7], a[6] * b[2] + a[7] * b[5] + a[8] * b[8],
];
const rotationX = (degrees: number): Matrix3 => {
  const r = degrees * Math.PI / 180, c = Math.cos(r), s = Math.sin(r);
  return [1, 0, 0, 0, c, -s, 0, s, c];
};
const rotationZ = (degrees: number): Matrix3 => {
  const r = degrees * Math.PI / 180, c = Math.cos(r), s = Math.sin(r);
  return [c, -s, 0, s, c, 0, 0, 0, 1];
};

/**
 * The turn that shows a TTS object, tilted by its saved rotX and rotZ, from above (`top`) or below (`bottom`, as seen
 * when it's turned over left to right, like a flipped card). Its turn about the table's up axis (rotY) is left out: on
 * the table that is the piece's own rotation (rotY − 180, as for every TTS object).
 *
 * TTS (Unity) reads an OBJ with x negated (its axes are left-handed), turns it by z then x (then y), and seen from above
 * by the bottom seat a piece at rotY 180 shows its −x to the right and its −z upwards. Composed, that's a proper turn.
 */
export function ttsView(rotX: number, rotZ: number, side: 'top' | 'bottom'): Matrix3 {
  const mirror: Matrix3 = [-1, 0, 0, 0, 1, 0, 0, 0, 1];
  // Table axes (x, y up, z) to the picture's: from above, right = −x, up = −z, towards the viewer = y; from below the
  // piece is turned over about the picture's vertical axis first.
  const look: Matrix3 = side === 'top' ? [-1, 0, 0, 0, 0, -1, 0, 1, 0] : [1, 0, 0, 0, 0, -1, 0, -1, 0];
  return multiply(look, multiply(rotationX(rotX), multiply(rotationZ(rotZ), mirror)));
}

/** A turn's quaternion (x, y, z, w). */
export function quaternionOf(m: Matrix3): Quaternion {
  const [m00, m01, m02, m10, m11, m12, m20, m21, m22] = m;
  const trace = m00 + m11 + m22;
  let x: number, y: number, z: number, w: number;
  if (trace > 0) {
    const s = 0.5 / Math.sqrt(trace + 1);
    w = 0.25 / s; x = (m21 - m12) * s; y = (m02 - m20) * s; z = (m10 - m01) * s;
  } else if (m00 > m11 && m00 > m22) {
    const s = 2 * Math.sqrt(1 + m00 - m11 - m22);
    w = (m21 - m12) / s; x = 0.25 * s; y = (m01 + m10) / s; z = (m02 + m20) / s;
  } else if (m11 > m22) {
    const s = 2 * Math.sqrt(1 + m11 - m00 - m22);
    w = (m02 - m20) / s; x = (m01 + m10) / s; y = 0.25 * s; z = (m12 + m21) / s;
  } else {
    const s = 2 * Math.sqrt(1 + m22 - m00 - m11);
    w = (m10 - m01) / s; x = (m02 + m20) / s; y = (m12 + m21) / s; z = 0.25 * s;
  }
  const round = (value: number) => Math.round(value * 1e9) / 1e9 || 0;
  return [round(x), round(y), round(z), round(w)];
}

/** How far turned vertices reach across and up the picture: its width and height in the mesh's units. */
export function viewSize(vertices: Float64Array, m: Matrix3): { width: number; height: number } | undefined {
  if (!vertices.length) return undefined;
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  for (let index = 0; index < vertices.length; index += 3) {
    const x = vertices[index], y = vertices[index + 1], z = vertices[index + 2];
    const across = m[0] * x + m[1] * y + m[2] * z, up = m[3] * x + m[4] * y + m[5] * z;
    if (across < minX) minX = across; if (across > maxX) maxX = across;
    if (up < minY) minY = up; if (up > maxY) maxY = up;
  }
  return { width: maxX - minX, height: maxY - minY };
}
