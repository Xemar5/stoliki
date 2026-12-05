import { useSyncExternalStore } from 'react';

/**
 * The phone layout ("compact"): windows narrower than 761 CSS pixels, and short ones (a phone on its side) on touch
 * screens. There the panels open one at a time as drawers over the table or canvas, from a dock at the bottom of the
 * window, instead of sitting beside it. App marks the root element `data-layout="compact"`, which the styles follow,
 * so this query is the only place the breakpoint is written.
 */
export const COMPACT_LAYOUT_QUERY = '(max-width: 760px), (max-height: 500px) and (pointer: coarse)';

const query = () => typeof window !== 'undefined' && typeof window.matchMedia === 'function' ? window.matchMedia(COMPACT_LAYOUT_QUERY) : undefined;

function subscribe(change: () => void) {
  const list = query();
  list?.addEventListener('change', change);
  return () => list?.removeEventListener('change', change);
}

const snapshot = () => query()?.matches ?? false;

/** Whether the window has the phone layout; it follows the window as it is resized or turned. */
export function useCompactLayout() {
  return useSyncExternalStore(subscribe, snapshot, () => false);
}

/** The panels the compact layout opens as drawers: one at a time, or none. */
export type Drawer = 'library' | 'layers' | 'inspector';
