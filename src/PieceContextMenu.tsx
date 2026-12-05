import { useEffect, useLayoutEffect, useRef, useState, type MouseEvent, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { cssPx } from './uiScale';
import './pieceContextMenu.css';

/** Space kept between the menu and the window's edges, in viewport pixels. */
const MARGIN = 8;

/**
 * The selection's actions (the Selection tab's buttons) at the pointer, opened by right-clicking a piece. Pressing a
 * button closes it once the button acts (one that can't act says why and leaves it open); so do Escape, pressing
 * outside it, the wheel and leaving the window. The arrow keys, Home and End move between its buttons.
 */
export function PieceContextMenu({ x, y, title, children, onClose }: {
  /** The pointer, in viewport pixels. */
  x: number; y: number;
  /** What the actions act on, as the Selection tab names it. */
  title: string; children: ReactNode; onClose: () => void;
}) {
  const menu = useRef<HTMLDivElement>(null);
  // Below and right of the pointer, or above and left of it where the window has no room.
  const [place, setPlace] = useState<{ left: number; top: number }>();
  useLayoutEffect(() => {
    const element = menu.current;
    if (!element) return;
    const { width, height } = element.getBoundingClientRect();
    const left = x + width > window.innerWidth - MARGIN ? x - width : x;
    const top = y + height > window.innerHeight - MARGIN ? y - height : y;
    setPlace({
      left: cssPx(Math.max(MARGIN, Math.min(left, window.innerWidth - width - MARGIN))),
      top: cssPx(Math.max(MARGIN, Math.min(top, window.innerHeight - height - MARGIN))),
    });
  }, [x, y]);
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    // After the press's own focus change (the menu opens on a right press, which then focuses the piece).
    const focus = requestAnimationFrame(() => menu.current?.focus({ preventScroll: true }));
    const outside = (event: Event) => { if (!(event.target instanceof Node) || !menu.current?.contains(event.target)) close.current(); };
    // Escape closes the menu (and only that), and the arrow keys, Home and End move between its buttons wherever the
    // focus is, so they don't reach the table meanwhile.
    const key = (event: globalThis.KeyboardEvent) => {
      const buttons = [...menu.current?.querySelectorAll<HTMLButtonElement>('button:not(:disabled)') ?? []];
      const at = buttons.indexOf(document.activeElement as HTMLButtonElement);
      const next = event.key === 'ArrowDown' ? (at + 1) % buttons.length : event.key === 'ArrowUp' ? (at <= 0 ? buttons.length : at) - 1
        : event.key === 'Home' ? 0 : event.key === 'End' ? buttons.length - 1 : undefined;
      if (event.key !== 'Escape' && (next === undefined || !buttons.length)) return;
      event.preventDefault(); event.stopImmediatePropagation();
      if (event.key === 'Escape') close.current();
      else buttons[next!].focus();
    };
    const leave = () => close.current();
    window.addEventListener('pointerdown', outside, true);
    window.addEventListener('wheel', outside, true);
    window.addEventListener('keydown', key, true);
    window.addEventListener('blur', leave);
    window.addEventListener('resize', leave);
    return () => {
      cancelAnimationFrame(focus);
      window.removeEventListener('pointerdown', outside, true);
      window.removeEventListener('wheel', outside, true);
      window.removeEventListener('keydown', key, true);
      window.removeEventListener('blur', leave);
      window.removeEventListener('resize', leave);
    };
  }, []);
  const acted = (event: MouseEvent<HTMLDivElement>) => {
    const button = (event.target as Element).closest('button');
    if (button && !button.disabled && button.getAttribute('aria-disabled') !== 'true') onClose();
  };
  return createPortal(<div ref={menu} className="piece-context-menu" role="toolbar" aria-orientation="vertical" aria-label={`Actions for ${title}`} tabIndex={-1}
    style={place ?? { left: cssPx(x), top: cssPx(y), visibility: 'hidden' }} onClick={acted} onContextMenu={event => event.preventDefault()}>
    <div className="piece-context-menu-title" title={title}>{title}</div>
    {children}
  </div>, document.body);
}
