import { useLayoutEffect, useRef, useState } from 'react';
import { Layers } from 'lucide-react';
import './loadingScreen.css';

/** How long the screen waits for the table's pictures before showing the table anyway. */
const PICTURES_WAIT = 20_000;

/**
 * What covers the app while a project loads: from before its table's first render (slow for big projects) until the
 * table's pictures have loaded, or PICTURES_WAIT has passed, or the player chooses to see the table at once. It looks
 * like the screen index.html shows while the app starts, so one follows the other without a jump.
 *
 * `drawn` says the table has been rendered: until then there are no pictures to count (and a table still on screen is
 * the one being left). A table with no pictures still to load is shown at once: the screen goes before the next paint,
 * so a small project (or one whose pictures the browser already has) opens without it flashing up.
 */
export function LoadingScreen({ name, detail, drawn, onDone }: { name: string; detail?: string; drawn: boolean; onDone: () => void }) {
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
  }, [drawn]);
  const counting = drawn && pictures && pictures.total > 0;
  return <div className="loading-screen" role="status" aria-live="polite" aria-label={`Loading ${name}`}>
    <span className="loading-mark"><Layers size={30} strokeWidth={1.8} /></span>
    <div className="loading-text">
      <p className="loading-kicker">LOADING</p>
      <h1>{name}</h1>
      {detail && <p className="loading-detail">{detail}</p>}
    </div>
    <div className="loading-progress">
      <div className={`loading-bar${counting ? '' : ' indeterminate'}`}><span style={counting ? { width: `${Math.round(pictures.done / pictures.total * 100)}%` } : undefined} /></div>
      <p>{!drawn ? 'Setting up the table…' : counting ? `Loading pictures: ${pictures.done} of ${pictures.total}` : 'Drawing the table…'}</p>
    </div>
    {drawn && <button type="button" className="text-button" onClick={() => done.current()}>Show the table now</button>}
  </div>;
}
