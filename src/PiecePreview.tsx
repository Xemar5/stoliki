import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ChevronLeft, ChevronRight, Layers } from 'lucide-react';
import { ComponentView, drawnExtent, type FacePart } from './ComponentView';
import { type Component, type Instance } from './domain';
import { previewPermission } from './playgroundPreview';
import { cssPx } from './uiScale';
import './playgroundPreview.css';

/** Space kept between a panned piece's edge and the window or the title and help bars, in page CSS pixels. */
const PREVIEW_MARGIN = 24;

/**
 * Where a piece of `size` sits along one axis of the visible band from `start` to `end`. A piece that fits is
 * centred; a larger one pans with the pointer, so the pointer at either end of the band shows that edge of the piece.
 */
function previewCentre(size: number, start: number, end: number, pointer: number | undefined) {
  const room = end - start, centre = (start + end) / 2, overflow = size - room;
  if (overflow <= 0 || room <= 1 || pointer === undefined) return centre;
  return centre + (.5 - Math.max(0, Math.min(1, (pointer - start) / room))) * overflow;
}

/** The zoom the last fullscreen preview was left at, for the next one (until the page reloads). */
let lastZoom = 1;

export function PiecePreview({ item, component, components, actor, viewer, pointer: openedAt, stackCount = 1, stack, parts, flippedParts, onClose }: {
  item: Instance; component: Component; components: Component[]; actor: string; viewer: boolean;
  /**
   * What it's combined with (see ViewProps.parts), drawn and fitted with it as one piece: as on the table, and as they'd
   * be with it flipped over (F).
   */
  parts?: FacePart[]; flippedParts?: FacePart[];
  /** How many pieces the previewed stack holds, shown as on the table. */
  stackCount?: number;
  /**
   * The pieces a stack search shows, which Shift+Q/E (and the title's buttons) step through: this one's place among
   * them, how many there are, and a step to the previous (-1) or next (1). A book then can't rotate.
   */
  stack?: { position: number; count: number; onStep: (delta: number) => void };
  /** The pointer position (viewport pixels) when the preview opened. */
  pointer?: { x: number; y: number }; onClose: () => void;
}) {
  const permission = previewPermission(item, component, actor, viewer);
  // Each fullscreen preview opens at the zoom the last one was left at.
  const [zoom, setZoom] = useState(() => lastZoom);
  useEffect(() => { lastZoom = zoom; }, [zoom]);
  const [flipped, setFlipped] = useState(false);
  const [rotation, setRotation] = useState(0);
  // A book's pages turn inside the preview only (from the page shown on the table); hidden content has no pages to read.
  const pages = component.kind === 'book' && !permission.hidden ? Math.max(1, component.rows.length) : 0;
  const [page, setPage] = useState(item.row);
  const turn = useCallback((delta: number) => setPage(value => Math.max(0, Math.min(pages - 1, value + delta))), [pages]);
  const steps = useRef(stack);
  steps.current = stack;
  // Re-evaluate permissions on every render, including while a remote seat/face changes.
  const back = permission.canFlip ? permission.back !== flipped : permission.back;
  const shownParts = permission.hidden ? undefined : flipped ? flippedParts : parts;
  // All it draws is fitted, panned and turned about its middle: a face drawing past its box, and what it's combined with.
  const extent = drawnExtent(component, components, back, shownParts);
  const extentWidth = extent.right - extent.left, extentHeight = extent.bottom - extent.top;
  const longest = useRef(0);
  longest.current = Math.max(extentWidth, extentHeight);
  const root = useRef<HTMLDivElement>(null);
  const art = useRef<HTMLDivElement>(null);
  const title = useRef<HTMLDivElement>(null);
  const help = useRef<HTMLDivElement>(null);
  const animation = useRef<Animation>(undefined);
  const settle = useRef<number>(undefined);
  // The pan is derived from the latest pointer position, so zooming, rotating and resizing re-aim the view as well as
  // moving the pointer. It is applied straight to the compositor animation instead of re-rendering on every move.
  const pointer = useRef(openedAt);
  const view = useRef({ zoom, rotation });
  const place = useCallback(() => {
    const element = art.current, frame = root.current;
    if (!element || !frame) return;
    const { zoom, rotation } = view.current;
    const turn = rotation * Math.PI / 180, cos = Math.abs(Math.cos(turn)), sin = Math.abs(Math.sin(turn));
    const width = (cos * extentWidth + sin * extentHeight) * zoom;
    const height = (sin * extentWidth + cos * extentHeight) * zoom;
    // Layout sizes are page CSS pixels; pointer and bounding-rect positions are viewport pixels.
    const rect = frame.getBoundingClientRect(), frameWidth = frame.clientWidth, frameHeight = frame.clientHeight;
    const at = pointer.current && { x: cssPx(pointer.current.x - rect.left), y: cssPx(pointer.current.y - rect.top) };
    const top = (title.current?.offsetHeight ?? 0) + PREVIEW_MARGIN, bottom = frameHeight - (help.current?.offsetHeight ?? 0) - PREVIEW_MARGIN;
    const x = previewCentre(width, PREVIEW_MARGIN, frameWidth - PREVIEW_MARGIN, at?.x) - frameWidth / 2;
    const y = previewCentre(height, top, bottom, at?.y) - frameHeight / 2;
    const transform = `translate(-50%, -50%) translate(${x}px, ${y}px) rotate(${rotation}deg) scale(${zoom})`;
    const frames = [{ transform }, { transform }];
    const effect = animation.current?.effect;
    if (animation.current?.playState === 'running' && effect instanceof KeyframeEffect) effect.setKeyframes(frames);
    else animation.current = element.animate(frames, { duration: 1000, iterations: Infinity });
    // An animated layer is stretched rather than redrawn when zoomed; once the view rests, a plain transform lets the
    // browser redraw the piece sharp at its zoom.
    window.clearTimeout(settle.current);
    settle.current = window.setTimeout(() => { element.style.transform = transform; animation.current?.cancel(); animation.current = undefined; }, 150);
  }, [extentWidth, extentHeight]);
  useLayoutEffect(() => {
    view.current = { zoom, rotation };
    place();
  }, [place, rotation, zoom]);
  useEffect(() => {
    const observer = new ResizeObserver(() => place());
    for (const element of [root.current, title.current, help.current]) if (element) observer.observe(element);
    return () => observer.disconnect();
  }, [place]);
  useEffect(() => () => { window.clearTimeout(settle.current); animation.current?.cancel(); }, []);
  useEffect(() => {
    const previous = document.activeElement;
    const element = root.current;
    element?.focus();
    const wheel = (event: WheelEvent) => {
      event.preventDefault(); event.stopImmediatePropagation();
      // Out until the longest side is about 200 pixels, however big the component.
      setZoom(value => Math.max(Math.min(.1, 200 / longest.current), Math.min(8, value * (event.deltaY > 0 ? .9 : 1.1))));
    };
    element?.addEventListener('wheel', wheel, { passive: false });
    return () => {
      element?.removeEventListener('wheel', wheel);
      if (previous instanceof HTMLElement && previous.isConnected) previous.focus({ preventScroll: true });
    };
  }, []);
  useEffect(() => {
    const key = (event: KeyboardEvent) => {
      // Capture before the app's undo and playground command listeners.
      event.preventDefault(); event.stopImmediatePropagation();
      if (event.repeat || event.isComposing) return;
      const key = event.key.toLowerCase();
      if (key === 'escape' || (key === 'z' && !event.ctrlKey && !event.metaKey && !event.altKey)) onClose();
      if (event.ctrlKey || event.metaKey || event.altKey) return;
      if (key === 'f' && permission.canFlip) setFlipped(value => !value);
      // A book turns its pages with Q/E and rotates with Shift+Q/E; other pieces rotate with Q/E. In a stack search,
      // Shift+Q/E steps to the previous or next piece instead.
      if (key === 'q' || key === 'e') {
        const delta = key === 'q' ? -1 : 1;
        if (steps.current && event.shiftKey) steps.current.onStep(delta);
        else if (pages && !event.shiftKey) turn(delta);
        else if (pages || !event.shiftKey) setRotation(value => value + delta * (component.rotationStep ?? 90));
      }
    };
    window.addEventListener('keydown', key, true);
    return () => {
      window.removeEventListener('keydown', key, true);
    };
  }, [onClose, pages, permission.canFlip, turn, component.rotationStep]);
  return createPortal(<div ref={root} tabIndex={-1} role="dialog" aria-modal="true" data-theme-fixed aria-label={`Fullscreen preview: ${component.name}`}
    className="piece-preview-fullscreen" onClick={onClose} onPointerDown={event => event.stopPropagation()}
    onPointerMove={event => { pointer.current = { x: event.clientX, y: event.clientY }; place(); }}>
    <div ref={art} className="piece-preview-art" data-back={back} data-rotation={rotation} style={{ width: extentWidth, height: extentHeight }}>
      <div className="piece-preview-face" style={extent.left || extent.top ? { transform: `translate(${-extent.left}px, ${-extent.top}px)` } : undefined}>
        <ComponentView component={component} components={components} row={pages ? page : item.row} back={back} hidden={permission.hidden} piece={item.id} inputs={item.inputs} parts={shownParts} /></div></div>
    <div ref={title} className="piece-preview-title"><strong>{component.name}</strong>
      {stackCount > 1 && <span className="piece-preview-stack-count" aria-label={`Stack of ${stackCount}`}><Layers size={13} aria-hidden="true" /> {stackCount}</span>}
      {stack && stack.count > 1 && <span className="piece-preview-pages" role="group" aria-label="Pieces in the stack" onClick={event => event.stopPropagation()}>
        <button type="button" aria-label="Previous piece" title="Previous piece (Shift+Q)" disabled={stack.position <= 0} onClick={() => stack.onStep(-1)}>
          <ChevronLeft size={15} aria-hidden="true" /><kbd>⇧Q</kbd></button>
        <span className="piece-preview-page" aria-live="polite" style={{ minWidth: `${`Piece ${stack.count} of ${stack.count}`.length + 1}ch` }}>Piece {stack.position + 1} of {stack.count}</span>
        <button type="button" aria-label="Next piece" title="Next piece (Shift+E)" disabled={stack.position >= stack.count - 1} onClick={() => stack.onStep(1)}>
          <kbd>⇧E</kbd><ChevronRight size={15} aria-hidden="true" /></button>
      </span>}
      {pages > 0 && <span className="piece-preview-pages" role="group" aria-label="Book pages" onClick={event => event.stopPropagation()}>
        <button type="button" aria-label="Previous page" title="Previous page (Q)" disabled={page <= 0} onClick={() => turn(-1)}>
          <ChevronLeft size={15} aria-hidden="true" /><kbd>Q</kbd></button>
        {/* Wide enough for the longest page number, so the buttons don't shift as pages turn. */}
        <span className="piece-preview-page" aria-live="polite" style={{ minWidth: `${`Page ${pages} of ${pages}`.length + 1}ch` }}>Page {page + 1} of {pages}</span>
        <button type="button" aria-label="Next page" title="Next page (E)" disabled={page >= pages - 1} onClick={() => turn(1)}>
          <kbd>E</kbd><ChevronRight size={15} aria-hidden="true" /></button>
      </span>}
      <span>{Math.round(zoom * 100)}%</span></div>
    <div ref={help} className="piece-preview-help">
      <span>Wheel · Zoom</span><span>Move pointer · Pan</span>
      {permission.canFlip ? <span>F · Flip</span> : <span>Back only</span>}
      {pages > 0 ? <><span>Q / E · Turn page</span>{!stack && <span>Shift+Q / Shift+E · Rotate</span>}</> : <span>Q / E · Rotate</span>}
      {stack && <span>Shift+Q / Shift+E · Previous / next piece</span>}<span>Click / Z / Esc · Close</span>
      <small>Preview only · Your table stays unchanged</small>
    </div>
  </div>, document.body);
}
