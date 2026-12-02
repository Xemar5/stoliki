import { useLayoutEffect, useRef, useState } from 'react';
import './projectProgress.css';

/** How long a loading project waits for its table's pictures before showing the table anyway. */
const PICTURES_WAIT = 20_000;

/**
 * A project loading or closing, shown as a progress bar under its card on Home. A loading project's table renders behind
 * Home (see `backstage` in App) and is shown once its pictures have loaded, or PICTURES_WAIT has passed, or the player
 * chooses to see it at once. `drawn` says the table has been rendered; `keepTable` that the table on screen when it
 * started stays rendered behind Home until then (it was open in the workspace, so clearing it waits for the next step).
 */
export type ProjectProgress = { projectId: string; detail: string; closing?: boolean; drawn: boolean; keepTable: boolean };

/** What the bar under a project's card shows. `percent` is left out while the step's length isn't known. */
export type ProgressView = { id: string; closing: boolean; detail: string; text: string; percent?: number; onSkip?: () => void };

/**
 * Counts the pictures of the table rendered behind Home while `active`, and calls `onDone` once they have loaded (or
 * PICTURES_WAIT has passed). A table with no pictures still to load is done at once: before the next paint, so a small
 * project (or one whose pictures the browser already has) opens without its progress flashing up.
 */
export function usePictureWait(active: boolean, onDone: () => void) {
  const [pictures, setPictures] = useState<{ done: number; total: number }>();
  const done = useRef(onDone);
  done.current = onDone;
  useLayoutEffect(() => {
    if (!active) { setPictures(undefined); return; }
    const started = performance.now();
    const seen = new Set<string>();
    // Pieces render their pictures as <img>s; a picture counts once whatever number of pieces show it. Broken ones count
    // as loaded (the table shows them broken either way).
    const waiting = () => {
      const table = document.querySelector('.table-viewport');
      const images = table ? [...table.querySelectorAll('img')] : [];
      for (const image of images) if (image.src) seen.add(image.src);
      const pending = new Set(images.filter(image => image.src && !image.complete).map(image => image.src));
      return { table, pending: pending.size };
    };
    // Checked right after the table's render, before it's painted.
    const first = waiting();
    if (!first.pending) { done.current(); return; }
    setPictures({ done: seen.size - first.pending, total: seen.size });
    let settled = 0;
    const timer = window.setInterval(() => {
      const { table, pending } = waiting();
      setPictures({ done: seen.size - pending, total: seen.size });
      // Done once nothing has been waiting for two checks in a row (the table can add pictures as it settles).
      settled = table && !pending ? settled + 1 : 0;
      if (settled >= 2 || performance.now() - started > PICTURES_WAIT) done.current();
    }, 120);
    return () => window.clearInterval(timer);
  }, [active]);
  return active ? pictures : undefined;
}

/** The step a loading or closing project is on, for the bar under its card. */
export function progressView(progress: ProjectProgress, pictures: { done: number; total: number } | undefined, onSkip: () => void): ProgressView {
  const base = { id: progress.projectId, closing: !!progress.closing, detail: progress.detail };
  if (progress.closing) return { ...base, text: 'Saving and clearing the table…' };
  if (!progress.drawn) return { ...base, text: 'Setting up the table…' };
  if (!pictures?.total) return { ...base, text: 'Drawing the table…', onSkip };
  return { ...base, text: `Loading pictures: ${pictures.done} of ${pictures.total}`, percent: Math.round(pictures.done / pictures.total * 100), onSkip };
}

/** Brings the bar into view once, when it appears (the card may be further down Home). */
const reveal = (element: HTMLElement | null) => element?.scrollIntoView({ block: 'nearest' });

/** The progress bar under a loading or closing project's card on Home. */
export function ProjectProgressBar({ name, view }: { name: string; view: ProgressView }) {
  return <div className={`project-progress${view.closing ? ' closing' : ''}`} role="status" aria-live="polite" aria-label={`${view.closing ? 'Closing' : 'Loading'} ${name}`}
    ref={reveal}>
    <div className={`loading-bar${view.percent === undefined ? ' indeterminate' : ''}`} role="progressbar" aria-label={view.closing ? 'Closing progress' : 'Loading progress'}
      aria-valuemin={0} aria-valuemax={100} aria-valuenow={view.percent}><span style={view.percent === undefined ? undefined : { width: `${view.percent}%` }} /></div>
    <p><span className="project-progress-detail">{view.detail}</span><span className="project-progress-step">{view.text}</span>
      {view.onSkip && <button type="button" className="text-button" onClick={view.onSkip}>Show the table now</button>}</p>
  </div>;
}
