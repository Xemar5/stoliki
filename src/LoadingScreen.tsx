import { useLayoutEffect, useRef, useState } from 'react';
import { Layers } from 'lucide-react';
import './loadingScreen.css';

/** How long the screen waits for the table's pictures before showing the table anyway (and Home's, when closing). */
const PICTURES_WAIT = 20_000, CLOSING_PICTURES_WAIT = 5_000;

/**
 * What covers the app while a project loads: from before its table's first render (slow for big projects) until the
 * table's pictures have loaded, or PICTURES_WAIT has passed, or the player chooses to see the table at once. It looks
 * like the screen index.html shows while the app starts, so one follows the other without a jump.
 *
 * `drawn` says the table has been rendered: until then there are no pictures to count (and a table still on screen is
 * the one being left). A table with no pictures still to load is shown at once: the screen goes before the next paint,
 * so a small project (or one whose pictures the browser already has) opens without it flashing up.
 *
 * `closing` shows it while a project closes instead: from before its table is cleared (slow for big projects) until
 * Home has rendered and its pictures have loaded, the same way.
 */
export function LoadingScreen({ name, detail, drawn, closing = false, onDone }: { name: string; detail?: string; drawn: boolean; closing?: boolean; onDone: () => void }) {
  const [pictures, setPictures] = useState<{ done: number; total: number }>();
  const done = useRef(onDone);
  done.current = onDone;
  useLayoutEffect(() => {
    if (!drawn) return;
    const started = performance.now();
    const seen = new Set<string>();
    // Pieces render their pictures as <img>s; a picture counts once whatever number of pieces show it. Broken ones count
    // as loaded (the table shows them broken either way).
    const waiting = () => {
      const table = document.querySelector(closing ? '.home-screen' : '.table-viewport');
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
      if (settled >= 2 || performance.now() - started > (closing ? CLOSING_PICTURES_WAIT : PICTURES_WAIT)) done.current();

    }, 120);
    return () => window.clearInterval(timer);
  }, [drawn, closing]);
  const counting = drawn && pictures && pictures.total > 0;
  // Closing has two steps before the pictures: clearing the table, then drawing Home.
  const steps = !drawn ? { percent: closing ? 30 : 0, text: closing ? 'Saving and clearing the table…' : 'Setting up the table…' }
    : counting ? { percent: closing ? 60 + Math.round(pictures.done / pictures.total * 40) : Math.round(pictures.done / pictures.total * 100), text: `Loading pictures: ${pictures.done} of ${pictures.total}` }
    : { percent: closing ? 60 : 0, text: closing ? 'Opening your projects…' : 'Drawing the table…' };
  const determinate = closing || counting;
  return <div className={`loading-screen${closing ? ' closing' : ''}`} role="status" aria-live="polite" aria-label={`${closing ? 'Closing' : 'Loading'} ${name}`}>
    <span className="loading-mark"><Layers size={30} strokeWidth={1.8} /></span>
    <div className="loading-text">
      <p className="loading-kicker">{closing ? 'CLOSING' : 'LOADING'}</p>
      <h1>{name}</h1>
      {detail && <p className="loading-detail">{detail}</p>}
    </div>
    <div className="loading-progress">
      <div className={`loading-bar${determinate ? '' : ' indeterminate'}`} role="progressbar" aria-label={closing ? 'Closing progress' : 'Loading progress'}
        aria-valuemin={0} aria-valuemax={100} aria-valuenow={determinate ? steps.percent : undefined}><span style={determinate ? { width: `${steps.percent}%` } : undefined} /></div>
      <p>{steps.text}</p>
    </div>
    {drawn && <button type="button" className="text-button" onClick={() => done.current()}>{closing ? 'Show your projects now' : 'Show the table now'}</button>}

  </div>;
}
