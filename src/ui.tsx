import { X, Check, ChevronDown, ChevronLeft, ChevronRight, ChevronUp, Info } from 'lucide-react';
import { cloneElement, isValidElement, useEffect, useMemo, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent, type ReactNode, type RefObject } from 'react';

export function useSmoothHorizontalWheel(target: RefObject<HTMLDivElement | null>) {
  useEffect(() => {
    const element = target.current;
    if (!element) return;
    let frame: number | undefined, destination = element.scrollLeft, previous = 0;
    const stop = () => { if (frame !== undefined) cancelAnimationFrame(frame); frame = undefined; };
    const tick = (now: number) => {
      const elapsed = Math.min(now - previous, 50);
      previous = now;
      destination = Math.max(0, Math.min(destination, element.scrollWidth - element.clientWidth));
      const distance = destination - element.scrollLeft;
      element.scrollLeft = Math.abs(distance) <= 1 ? destination : element.scrollLeft + distance * (1 - Math.exp(-elapsed / 55));
      if (Math.abs(destination - element.scrollLeft) <= 1) { element.scrollLeft = destination; frame = undefined; }
      else frame = requestAnimationFrame(tick);
    };
    const wheel = (event: WheelEvent) => {
      if (event.ctrlKey || event.metaKey || element.scrollWidth <= element.clientWidth) return;
      const delta = Math.abs(event.deltaX) > Math.abs(event.deltaY) ? event.deltaX : event.deltaY;
      if (!delta) return;
      event.preventDefault();
      const amount = delta * (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? element.clientWidth : 1);
      destination = Math.max(0, Math.min((frame === undefined ? element.scrollLeft : destination) + amount, element.scrollWidth - element.clientWidth));
      if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) { stop(); element.scrollLeft = destination; }
      else if (frame === undefined) { previous = performance.now(); frame = requestAnimationFrame(tick); }
    };
    element.addEventListener('wheel', wheel, { passive: false });
    document.addEventListener('pointerdown', stop, true);
    window.addEventListener('blur', stop);
    return () => { stop(); element.removeEventListener('wheel', wheel); document.removeEventListener('pointerdown', stop, true); window.removeEventListener('blur', stop); };
  }, [target]);
}

export function ScrollArrows({ target, left, right, label }: {
  target: RefObject<HTMLDivElement | null>; left: boolean; right: boolean; label: string;
}) {
  const frame = useRef<number | null>(null);
  const stop = () => { if (frame.current !== null) cancelAnimationFrame(frame.current); frame.current = null; };
  useEffect(() => {
    window.addEventListener('blur', stop);
    return () => { stop(); window.removeEventListener('blur', stop); };
  }, []);
  return <>{([-1, 1] as const).map(direction => {
    const available = direction === -1 ? left : right;
    return available && <button key={direction} type="button" className={`horizontal-scroll-arrow scroll-${direction === -1 ? 'left' : 'right'}`}
      aria-label={`Scroll ${label} ${direction === -1 ? 'left' : 'right'}`}
      onPointerDown={event => {
        if (event.button !== 0) return;
        event.preventDefault(); stop();
        event.currentTarget.setPointerCapture(event.pointerId);
        let previous = performance.now();
        const tick = (now: number) => {
          const element = target.current;
          if (!element) { stop(); return; }
          const before = element.scrollLeft;
          element.scrollLeft += direction * Math.min(now - previous, 50) * .4;
          previous = now;
          if (element.scrollLeft === before && (direction < 0 ? element.scrollLeft <= 0 : element.scrollLeft + element.clientWidth >= element.scrollWidth - 1)) { stop(); return; }
          frame.current = requestAnimationFrame(tick);
        };
        frame.current = requestAnimationFrame(tick);
      }}
      onPointerUp={stop} onPointerCancel={stop} onLostPointerCapture={stop}
      onClick={event => { if (event.detail === 0) target.current?.scrollBy({ left: direction * 80 }); }}>
      {direction === -1 ? <ChevronLeft size={16} /> : <ChevronRight size={16} />}
    </button>;
  })}</>;
}

export function HorizontalScroll({ children, label, contentClassName = '', className = '', target }: {
  children: ReactNode; label: string; contentClassName?: string; className?: string; target?: RefObject<HTMLDivElement | null>;
}) {
  const internal = useRef<HTMLDivElement>(null);
  const ref = target ?? internal;
  useSmoothHorizontalWheel(ref);
  const [edges, setEdges] = useState({ left: false, right: false });
  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    const measure = () => setEdges(previous => {
      const left = element.scrollLeft > 1, right = element.scrollLeft + element.clientWidth < element.scrollWidth - 1;
      return previous.left === left && previous.right === right ? previous : { left, right };
    });
    const resize = new ResizeObserver(measure);
    const observe = () => {
      resize.disconnect(); resize.observe(element);
      for (const child of element.children) resize.observe(child);
      measure();
    };
    const mutations = new MutationObserver(observe);
    mutations.observe(element, { childList: true, subtree: true, characterData: true });
    element.addEventListener('scroll', measure);
    observe();
    return () => { resize.disconnect(); mutations.disconnect(); element.removeEventListener('scroll', measure); };
  }, [ref]);
  return <div className={`horizontal-scroll ${className}${edges.left ? ' overflow-left' : ''}${edges.right ? ' overflow-right' : ''}`}>
    <div ref={ref} className={`horizontal-scroll-content ${contentClassName}`} aria-label={label}>{children}</div>
    <ScrollArrows target={ref} {...edges} label={label} />
  </div>;
}

export function Modal({ title, subtitle, children, onClose, wide = false, fullscreen = false }: {
  title: string; subtitle?: string; children: ReactNode; onClose: () => void; wide?: boolean;
  /** Fills the window (its content can grow with it). */
  fullscreen?: boolean;
}) {
  useEffect(() => {
    const handler = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [onClose]);
  return <div className={`modal-backdrop${fullscreen ? ' fullscreen' : ''}`} onMouseDown={e => { if (e.target === e.currentTarget) onClose(); }}>
    <section className={`modal ${wide ? 'modal-wide' : ''}${fullscreen ? ' modal-fullscreen' : ''}`} role="dialog" aria-modal="true" aria-label={title}>
      <header className="modal-header"><div><h2>{title}</h2>{subtitle && <p>{subtitle}</p>}</div>
        <button className="icon-button" onClick={onClose} aria-label="Close dialog"><X size={20} /></button></header>
      {children}
    </section>
  </div>;
}
export function Toggle({ label, checked, onChange, description, disabled = false }: {
  label: string; checked: boolean; onChange: (value: boolean) => void; description?: string; disabled?: boolean;
}) {
  return <label className={`toggle-row ${disabled ? 'disabled' : ''}`}><span>{label}{description && <small>{description}</small>}</span>
    <input type="checkbox" checked={checked} onChange={e => onChange(e.target.checked)} disabled={disabled} />
    <span className="toggle-track"><span>{checked && <Check size={10} />}</span></span>
  </label>;
}
/** A small info icon whose explanation shows as a tooltip (and is read by screen readers). */
export function InfoTip({ text }: { text: string }) {
  return <span className="info-tip" role="img" aria-label={text} title={text} tabIndex={0}><Info size={12} aria-hidden="true" /></span>;
}
/** A compact heading for a group of inspector settings, with optional actions on the right. */
/** Which collapsible blocks are open, by name: kept for the session, so a block stays open (or closed) across selections. */
const openBlocks = new Map<string, boolean>();
/**
 * A setting whose size varies (seat lists, tag filters, tags, point lists) folded into a block: its title and a
 * one-line summary of its value, opening to the full control. Closed at first; it stays as you leave it.
 */
export function Collapsible({ name, title, summary, hint, children }: { name: string; title: string; summary?: ReactNode; hint?: string; children: ReactNode }) {
  const [open, setOpen] = useState(() => openBlocks.get(name) ?? false);
  return <details className="collapsible-block" open={open} onToggle={event => { const next = event.currentTarget.open; openBlocks.set(name, next); setOpen(next); }}>
    <summary><ChevronRight size={12} className="collapsible-chevron" aria-hidden="true" /><span className="collapsible-title">{title}</span>
      {summary !== undefined && <span className="collapsible-summary">{summary}</span>}{hint && <InfoTip text={hint} />}</summary>
    <div className="collapsible-body">{children}</div>
  </details>;
}

export function SectionTitle({ title, hint, children }: { title: string; hint?: string; children?: ReactNode }) {
  return <div className="inspector-subtitle"><h4>{title}{hint && <InfoTip text={hint} />}</h4>{children && <div className="inspector-subtitle-actions">{children}</div>}</div>;
}
export function Field({ label, children, icon, hint }: { label: string; children: ReactNode; icon?: ReactNode; hint?: string }) {
  const control = isValidElement<{ 'aria-label'?: string }>(children) &&
    typeof children.type === 'string' && ['input', 'select', 'textarea'].includes(children.type)
    ? cloneElement(children, { 'aria-label': children.props['aria-label'] ?? label }) : children;
  return <label className="field"><span className={icon ? 'field-icon-label' : undefined} title={icon ? label : undefined}>
    {icon ? <><span aria-hidden="true">{icon}</span><span className="visually-hidden">{label}</span></> : label}
    {hint && <InfoTip text={hint} />}
  </span>{control}</label>;
}
/** A row of icon buttons choosing one value (text alignment, case and similar), like a segmented control. */
export function IconChoice<T extends string>({ label, value, options, onChange, disabled = false }: {
  label: string; value: T | undefined; options: readonly { value: T; label: string; icon: ReactNode }[]; onChange: (value: T) => void; disabled?: boolean;
}) {
  return <div className="field"><span>{label}</span><div className="icon-choice" role="radiogroup" aria-label={label}>
    {options.map(option => <button key={option.value} type="button" role="radio" aria-checked={value === option.value} aria-label={option.label} title={option.label}
      disabled={disabled} className={value === option.value ? 'active' : ''} onClick={() => onChange(option.value)}>{option.icon}</button>)}
  </div></div>;
}
export function Notice({ message, children, className = 'error-banner', role = 'alert', hidden = false }: {
  message: string; children?: ReactNode; className?: string; role?: 'alert' | 'status'; hidden?: boolean;
}) {
  const [dismissed, setDismissed] = useState(false);
  useEffect(() => setDismissed(false), [message]);
  if (!message || dismissed) return null;
  return <div className={`${className} dismissible-notice`} role={role} hidden={hidden}>
    <div className="notice-content"><span>{message}</span>{children}</div>
    <button type="button" className="icon-button notice-close" aria-label="Dismiss notification" title="Dismiss notification" onClick={() => setDismissed(true)}><X size={16} /></button>
  </div>;
}
export function ColorField({ label, value: committed, onChange, deferred = false, alpha = true, onPreview }: {
  label: string; value: string; onChange: (value: string) => void;
  /** Offer an alpha slider; without it the color is always opaque. */
  alpha?: boolean;
  /** Report the color only when an edit finishes (slider release, picker close, text blur or Enter). */
  deferred?: boolean;
  /** With `deferred`: each color while it's being changed, to show it before it's reported; undefined once the edit ends. */
  onPreview?: (value: string | undefined) => void;
}) {
  const [draft, setDraft] = useState(committed);
  const latest = useRef(committed);
  const container = useRef<HTMLDivElement>(null);
  useEffect(() => { setDraft(committed); latest.current = committed; }, [committed]);
  const value = deferred ? draft : committed;
  const report = (next: string) => { if (deferred) { latest.current = next; setDraft(next); onPreview?.(next); } else onChange(next); };
  useEffect(() => {
    const element = container.current; if (!deferred || !element) return;
    const change = () => { if (latest.current !== committed) onChange(latest.current); onPreview?.(undefined); };
    element.addEventListener('change', change);
    return () => element.removeEventListener('change', change);
  }, [deferred, committed, onChange, onPreview]);
  const parsed = useMemo(() => {
    if (!CSS.supports('color', value)) return null;
    const context = document.createElement('canvas').getContext('2d');
    if (!context) throw new Error('Unable to initialize the color picker.');
    context.fillStyle = value;
    const normalized = context.fillStyle;
    const hex = normalized.match(/^#([0-9a-f]{6})([0-9a-f]{2})?$/i);
    if (hex) return { rgb: `#${hex[1]}`, alpha: hex[2] ? parseInt(hex[2], 16) : 255 };
    const rgba = normalized.match(/^rgba?\(([\d.]+),\s*([\d.]+),\s*([\d.]+)(?:,\s*([\d.]+))?\)$/);
    if (!rgba) return null;
    return {
      rgb: `#${rgba.slice(1, 4).map(channel => Math.round(Number(channel)).toString(16).padStart(2, '0')).join('')}`,
      alpha: Math.round(Number(rgba[4] ?? 1) * 255),
    };
  }, [value]);
  const withAlpha = (rgb: string, opacity: number) => !alpha || opacity === 255 ? rgb : `${rgb}${opacity.toString(16).padStart(2, '0')}`;
  return <div ref={container} className="field color-field"><span>{label}</span>
    <div className="color-input">
      <input type="color" aria-label={label} value={parsed?.rgb ?? '#000000'} disabled={!parsed}
        style={parsed ? { '--swatch': value } as CSSProperties : undefined}
        onChange={event => { if (parsed) report(withAlpha(event.target.value, parsed.alpha)); }} />
      <input aria-label={`${label} value`} value={value} onChange={event => report(event.target.value)}
        onKeyDown={event => { if (deferred && event.key === 'Enter') event.currentTarget.blur(); }} />
    </div>
    {alpha && <div className="color-alpha"><span>Alpha</span><input type="range" aria-label={`${label} alpha`} min={0} max={255} step={1} value={parsed?.alpha ?? 255} disabled={!parsed}
      onChange={event => { if (parsed) report(withAlpha(parsed.rgb, event.target.valueAsNumber)); }} />
      <output>{parsed ? `${Math.round(parsed.alpha / 255 * 100)}%` : 'N/A'}</output>
    </div>}
  </div>;
}
/** Shows at most two decimals, without trailing zeros or floating-point noise. */
const shown = (value: number) => String(Number(value.toFixed(2)));
export function NumberField({ label, value, onChange, min, max, step = 1, icon, deferred = false, disabled = false, title, mixed = false, hint, placeholder = '–', onPreview }: {
  label: string; value: number; onChange: (n: number) => void; min?: number; max?: number; step?: number; icon?: ReactNode; disabled?: boolean; title?: string;
  /** Report the value only when typing, stepping or scrubbing finishes. */
  deferred?: boolean;
  /**
   * With `deferred`: each value while it's being typed, stepped or scrubbed, to show it before it's reported (as the
   * designer's canvas does); undefined once the edit ends, after `onChange`.
   */
  onPreview?: (value: number | undefined) => void;
  /** The selection has different values: show “–” until a new value is entered for all of them. */
  mixed?: boolean;
  hint?: string;
  /** Shown while `mixed` (or unset), e.g. “Auto”. */
  placeholder?: string;
}) {
  const [draft, setDraft] = useState(mixed ? '' : shown(value));
  const [editing, setEditing] = useState(false);
  const [scrubbing, setScrubbing] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  /**
   * A press on the number or on one of its arrows. Moving it 4px up or down scrubs: the value follows the pointer (a step
   * per 4px, up to increase) from where it was pressed. An arrow steps at once and, held still, keeps stepping.
   */
  const drag = useRef<{ pointer: number; y: number; base: number; next?: number; scrubbing: boolean; repeat?: number }>(null);
  const committed = useRef<number>(undefined);
  useEffect(() => { committed.current = undefined; if (!editing && !drag.current?.scrubbing) setDraft(mixed ? '' : shown(value)); }, [value, editing, mixed]);
  useEffect(() => () => { window.clearTimeout(drag.current?.repeat); if (drag.current?.scrubbing) document.documentElement.classList.remove('number-scrubbing'); }, []);
  const clamp = (n: number) => Math.min(max ?? Infinity, Math.max(min ?? -Infinity, Number(n.toFixed(10))));
  const report = (next: number) => { if (drag.current) drag.current.next = next; setDraft(shown(next)); if (!deferred) onChange(next); else onPreview?.(next); };
  const startDrag = (e: ReactPointerEvent<HTMLElement>) => {
    // A number typed but not entered yet is where stepping starts.
    const typed = Number(draft);
    const base = editing && draft.trim() && Number.isFinite(typed) ? clamp(typed) : value;
    drag.current = { pointer: e.pointerId, y: e.clientY, base, scrubbing: false };
    e.currentTarget.setPointerCapture(e.pointerId);
    return drag.current;
  };
  const moveDrag = (e: ReactPointerEvent<HTMLElement>) => {
    const press = drag.current;
    if (!press || press.pointer !== e.pointerId) return;
    if (!press.scrubbing) {
      if (Math.abs(press.y - e.clientY) < 4) return;
      // Scrubbing: no more repeats, the text is left (so moving doesn't select it) and the cursor shows the drag anywhere.
      press.scrubbing = true; window.clearTimeout(press.repeat);
      if (document.activeElement === input.current) input.current?.blur();
      window.getSelection()?.removeAllRanges();
      document.documentElement.classList.add('number-scrubbing'); setScrubbing(true);
    }
    report(clamp(press.base + Math.trunc((press.y - e.clientY) / 4) * step));
  };
  const endDrag = () => {
    const press = drag.current; drag.current = null;
    if (!press) return;
    window.clearTimeout(press.repeat);
    if (press.scrubbing) { document.documentElement.classList.remove('number-scrubbing'); setScrubbing(false); }
    if (deferred && press.next !== undefined && press.next !== value) { committed.current = press.next; onChange(press.next); }
    if (deferred && press.next !== undefined) onPreview?.(undefined);
  };
  const arrow = (direction: 1 | -1) => ({
    onPointerDown: (e: ReactPointerEvent<HTMLElement>) => {
      if (e.button !== 0 || disabled) return;
      e.preventDefault();
      const press = startDrag(e);
      const stepOnce = () => report(clamp((press.next ?? press.base) + direction * step));
      const repeat = () => { stepOnce(); press.repeat = window.setTimeout(repeat, 60); };
      stepOnce();
      press.repeat = window.setTimeout(repeat, 400);
    },
    onPointerMove: moveDrag, onPointerUp: endDrag, onPointerCancel: endDrag,
    // Inside the field's label a click would focus the number: the arrows step without taking you into the text.
    onClick: (e: { preventDefault: () => void }) => e.preventDefault(),
  });
  return <Field label={label} icon={icon} hint={hint}><span className="number-input"><input ref={input} aria-label={label} type="number" value={draft} min={min} max={max} step={step} disabled={disabled} title={title}
    placeholder={mixed ? placeholder : undefined}
    onFocus={() => setEditing(true)}
    onPointerDown={e => { if (e.button === 0) startDrag(e); }}
    onPointerMove={moveDrag}
    onPointerUp={endDrag}
    onPointerCancel={endDrag}
    onChange={e => {
      setDraft(e.target.value);
      const n = e.target.valueAsNumber;
      if (Number.isFinite(n) && n >= (min ?? -Infinity) && n <= (max ?? Infinity)) { if (!deferred) onChange(n); else onPreview?.(n); }
    }}
    onBlur={() => {
      const n = Number(draft);
      const typed = !!draft.trim() && Number.isFinite(n);
      // An untouched rounded display keeps the precise stored value.
      const next = typed && !(draft === shown(value) && !mixed) ? Math.min(max ?? Infinity, Math.max(min ?? -Infinity, n)) : value;
      setDraft(mixed && !typed ? '' : shown(next)); setEditing(false);
      if ((next !== value || (mixed && typed)) && next !== committed.current) onChange(next);
      if (deferred) onPreview?.(undefined);
    }}

    onKeyDown={e => { if (e.key === 'Enter') e.currentTarget.blur(); }} />
    {/* Mouse arrows in place of the browser's: the keyboard's Up and Down arrows step the field. */}
    {!disabled && <span className={`number-steppers${scrubbing ? ' active' : ''}`} aria-hidden="true">
      <span className="number-step" title="Increase (hold to repeat, drag to scrub)" {...arrow(1)}><ChevronUp size={10} strokeWidth={2.5} /></span>
      <span className="number-step" title="Decrease (hold to repeat, drag to scrub)" {...arrow(-1)}><ChevronDown size={10} strokeWidth={2.5} /></span>
    </span>}</span></Field>;
}
