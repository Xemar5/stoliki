/**
 * The labels under table pieces (TablePiece in src/Playground.tsx): how many a stack or bag holds, a book's page and who a
 * hidden piece is hidden from. They keep a fixed size on screen, so as a piece gets small on screen next to its label,
 * the label shrinks in steps: icon and text, just the icon, a dot in the label's colour, then none. Where each step
 * starts is a setting (Settings → Table → Labels under pieces), as the piece's size on screen in percent of the width
 * its labels have with their text.
 */
export type LabelMode = 'full' | 'icon' | 'dot' | 'none';
/** Below the first percentage no label, below the second a dot, below the third just the icon; above it, all of it. */
export type LabelSteps = readonly [number, number, number];
export const LABEL_STEP_MAX = 200;
export const LABEL_STEP = 5;
export const DEFAULT_LABEL_STEPS: LabelSteps = [15, 40, 100];
/** The modes from the smallest piece up, one per range between the steps, as Settings names them. */
export const LABEL_MODE_NAMES = ['Hidden', 'Dot', 'Icon', 'Icon and text'] as const;

/** Labels are drawn at this share of their size (.piece-labels in motion.css). */
const LABEL_SCALE = .72;
/** A full label is 26 px high and about 38 px wide plus 9 px a character; one with just its icon is 21 px square, a dot 10 px; they're 6 px apart. */
const LABEL_HEIGHT = 26, ICON_SIZE = 21, DOT_SIZE = 10, GAP = 6;

export type PieceLabelInfo = {
  /** How many pieces its stack (or bag) holds: 1 for a piece on its own. */
  count: number;
  /** For a bag: whether it never runs out (∞). */
  infinite?: boolean;
  bag?: boolean;
  /** In a persistent stack, which keeps its count even with one piece. */
  persistent?: boolean;
  /** Who it's hidden from, when that shows. */
  hidden?: string;
  /** A book's page (from 0) and how many it has. */
  page?: { row: number; pages: number };
};

/** The texts of a piece's labels, in the order they're drawn (none: it has no labels). */
export function pieceLabelTexts({ count, infinite, bag, persistent, hidden, page }: PieceLabelInfo): string[] {
  return [
    ...bag ? [infinite ? '∞' : String(count)] : count > 1 || persistent ? [String(count)] : [],
    ...hidden ? [hidden] : [],
    ...page ? [`${page.row + 1} / ${page.pages}`] : [],
  ];
}

/** How wide a piece's labels are on screen with their text, in pixels. */
export function labelWidth(texts: readonly string[]) {
  return LABEL_SCALE * texts.reduce((sum, text) => sum + 38 + 9 * [...text].length, GAP * Math.max(0, texts.length - 1));
}

/** How a piece `size` screen pixels across (its shorter side) shows its labels. */
export function labelMode(size: number, texts: readonly string[], steps: LabelSteps = DEFAULT_LABEL_STEPS): LabelMode {
  if (!texts.length) return 'full';
  const percent = 100 * size / labelWidth(texts);
  return percent < steps[0] ? 'none' : percent < steps[1] ? 'dot' : percent < steps[2] ? 'icon' : 'full';
}

/** How far a piece's labels reach out of its box, in screen pixels: they sit centred on its edge. */
export function labelReach(texts: readonly string[], mode: LabelMode) {
  if (!texts.length || mode === 'none') return 0;
  const each = (text: string) => mode === 'dot' ? DOT_SIZE : mode === 'icon' ? ICON_SIZE : 38 + 9 * [...text].length;
  const width = texts.reduce((sum, text) => sum + each(text), GAP * (texts.length - 1));
  const height = mode === 'dot' ? DOT_SIZE : mode === 'icon' ? ICON_SIZE : LABEL_HEIGHT;
  return LABEL_SCALE / 2 * Math.hypot(width, height) + 6;
}

/** Steps as saved: whole numbers within 0–LABEL_STEP_MAX, in order. */
export function cleanLabelSteps(steps: readonly number[]): LabelSteps {
  const [a, b, c] = steps.map(step => Math.round(Math.max(0, Math.min(LABEL_STEP_MAX, Number.isFinite(step) ? step : 0)))).sort((x, y) => x - y);
  return [a, b, c];
}
