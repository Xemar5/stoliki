import { useRef, type KeyboardEvent, type PointerEvent, type ReactNode } from 'react';
import { movedPast } from './touchGestures';
import './thresholdSlider.css';

/**
 * One slider with a handle per threshold, splitting its range into named parts (one more than the handles), each with
 * its own colour. Handles never cross: each stays between its neighbours (two may meet, leaving a part empty). Drag a
 * handle, press the track to bring the nearest one there, or use the keyboard on a handle (arrows a step, Page Up/Down
 * four, Home/End to its neighbours).
 */
export function ThresholdSlider({ values, min, max, step, parts, unit = '', labelledBy, onChange, children }: {
  values: readonly number[]; min: number; max: number; step: number;
  /** The parts' names, from the low end: values.length + 1 of them. */
  parts: readonly string[];
  unit?: string;
  labelledBy?: string;
  onChange: (values: number[]) => void;
  /** Drawn in each part under the track, by index (a sample of what the part means). */
  children?: (part: number) => ReactNode;
}) {
  const track = useRef<HTMLDivElement>(null);
  // A press: the handles it may move (several where they meet: the way it moves first picks one), where it began, and
  // how far from the handle's own value it pressed, so a press doesn't make the handle jump.
  const press = useRef<{ pointer: number; type: string; x: number; y: number; candidates: number[]; index?: number; offset: number; moved: boolean; track: boolean } | null>(null);
  const percent = (value: number) => `${(value - min) / (max - min) * 100}%`;
  const valueAt = (clientX: number) => {
    const box = track.current!.getBoundingClientRect();
    return min + (clientX - box.left) / Math.max(1, box.width) * (max - min);
  };
  const set = (index: number, value: number) => {
    const low = index > 0 ? values[index - 1] : min, high = index < values.length - 1 ? values[index + 1] : max;
    const next = Math.max(low, Math.min(high, Math.round(value / step) * step));
    if (next !== values[index]) onChange(values.map((old, i) => i === index ? next : old));
  };
  const nearest = (value: number) => {
    const distance = Math.min(...values.map(v => Math.abs(v - value)));
    return values.flatMap((other, i) => Math.abs(other - value) === distance ? [i] : []);
  };
  const start = (event: PointerEvent<HTMLElement>, candidates: number[], jump: boolean) => {
    if (event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
    const at = valueAt(event.clientX);
    // Pressing the track brings the nearest handle there at once (a tie is decided by the way the press moves).
    if (jump && candidates.length === 1) set(candidates[0], at);
    press.current = { pointer: event.pointerId, type: event.pointerType, x: event.clientX, y: event.clientY, candidates,
      index: candidates.length === 1 ? candidates[0] : undefined, offset: jump ? 0 : at - values[candidates[0]], moved: jump && candidates.length === 1, track: jump };
    track.current?.querySelector<HTMLElement>(`[data-handle="${candidates[candidates.length - 1]}"]`)?.focus();
  };
  const move = (event: PointerEvent<HTMLElement>) => {
    const current = press.current;
    if (!current || current.pointer !== event.pointerId) return;
    if (!current.moved && !movedPast(current, { x: event.clientX, y: event.clientY }, current.type)) return;
    current.moved = true;
    const value = valueAt(event.clientX) - current.offset;
    if (current.index === undefined) current.index = value < values[current.candidates[0]] ? current.candidates[0] : current.candidates[current.candidates.length - 1];
    set(current.index, value);
  };
  const end = (event: PointerEvent<HTMLElement>) => {
    const current = press.current;
    if (!current || current.pointer !== event.pointerId) return;
    // A tap on the track between handles that meet moves the one on the side it was tapped.
    if (!current.moved && current.index === undefined && current.track) {
      const value = valueAt(event.clientX);
      set(value < values[current.candidates[0]] ? current.candidates[0] : current.candidates[current.candidates.length - 1], value);
    }
    press.current = null;
  };
  const key = (event: KeyboardEvent<HTMLElement>, index: number) => {
    const low = index > 0 ? values[index - 1] : min, high = index < values.length - 1 ? values[index + 1] : max;
    const to = { ArrowLeft: values[index] - step, ArrowDown: values[index] - step, ArrowRight: values[index] + step, ArrowUp: values[index] + step,
      PageDown: values[index] - 4 * step, PageUp: values[index] + 4 * step, Home: low, End: high }[event.key];
    if (to === undefined) return;
    event.preventDefault();
    set(index, to);
  };
  const bounds = [min, ...values, max];
  return <div className="threshold-slider" role="group" aria-labelledby={labelledBy}>
    <div ref={track} className="threshold-track" onPointerDown={event => start(event, nearest(valueAt(event.clientX)), true)}
      onPointerMove={move} onPointerUp={end} onPointerCancel={() => { press.current = null; }}>
      {parts.map((part, i) => <span key={part} className={`threshold-part threshold-part-${i}`} style={{ left: percent(bounds[i]), width: `calc(${percent(bounds[i + 1])} - ${percent(bounds[i])})` }} />)}
      {values.map((value, i) => <span key={i} data-handle={i} className="threshold-handle" role="slider" tabIndex={0}
        aria-label={`${parts[i + 1]} from`} aria-valuemin={bounds[i]} aria-valuemax={bounds[i + 2]} aria-valuenow={value} aria-valuetext={`${value}${unit}`}
        style={{ left: percent(value) }} onPointerDown={event => start(event, values.flatMap((other, j) => other === value ? [j] : []), false)}
        onKeyDown={event => key(event, i)}><span className="threshold-value">{value}{unit}</span></span>)}
    </div>
    <ol className="threshold-legend">{parts.map((part, i) => <li key={part} className={`threshold-part-${i}`}>
      {children?.(i)}<span className="threshold-part-name"><strong>{part}</strong><small>{i === 0 ? `below ${bounds[1]}${unit}` : i === parts.length - 1 ? `from ${bounds[i]}${unit}` : `${bounds[i]}–${bounds[i + 1]}${unit}`}</small></span>
    </li>)}</ol>
  </div>;
}
