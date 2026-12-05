import { useCallback, useSyncExternalStore } from 'react';

/**
 * The phone layout ("compact"): windows narrower than 761 CSS pixels, and short ones (a phone on its side) on touch
 * screens. There the panels open one at a time as drawers over the table or canvas, from a dock at the bottom of the
 * window, instead of sitting beside it. App marks the root element `data-layout="compact"`, which the styles follow,
 * so this query is the only place the breakpoint is written.
 */
export const COMPACT_LAYOUT_QUERY = '(max-width: 760px), (max-height: 500px) and (pointer: coarse)';

/** A finger (or a pen) is the main pointer: a phone or a tablet, not a touchscreen laptop used with its touchpad. */
export const COARSE_POINTER_QUERY = '(pointer: coarse)';

const queries = new Map<string, MediaQueryList | undefined>();
const media = (text: string) => {
  if (!queries.has(text)) queries.set(text, typeof window !== 'undefined' && typeof window.matchMedia === 'function' ? window.matchMedia(text) : undefined);
  return queries.get(text);
};

/** Whether a media query matches, following it as the window is resized or turned. */
function useMedia(text: string) {
  const subscribe = useCallback((change: () => void) => {
    const list = media(text);
    list?.addEventListener('change', change);
    return () => list?.removeEventListener('change', change);
  }, [text]);
  return useSyncExternalStore(subscribe, () => media(text)?.matches ?? false, () => false);
}

/** Whether the window has the phone layout; it follows the window as it is resized or turned. */
export const useCompactLayout = () => useMedia(COMPACT_LAYOUT_QUERY);

/** Whether a finger is the main pointer (see COARSE_POINTER_QUERY). */
export const useCoarsePointer = () => useMedia(COARSE_POINTER_QUERY);

/** The panels the compact layout opens as drawers: one at a time, or none. */
export type Drawer = 'library' | 'layers' | 'inspector';
