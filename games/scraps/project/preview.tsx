// Contact sheet: renders every component variant with the app's own renderer.
// Open /games/scraps/project/preview.html while `npm run dev` is running.
// Query: ?c=<id filter>&s=<scale>&back (render back faces), ?pairs[=<faction>] (a faction's joined actions next to
// another faction's supporting actions, as setup pairs them; the first faction's by default)
import { Fragment } from 'react';
import { createRoot } from 'react-dom/client';
import { ComponentView } from '../../../src/ComponentView';
import '../../../src/styles.css';
import type { Component } from '../../../src/domain';

const params = new URLSearchParams(location.search);
const filter = params.get('c') ?? '', scale = Number(params.get('s') ?? 1), back = params.has('back');

async function main() {
  const archive = await (await fetch(`./scraps.tablecraft.json?t=${Date.now()}`)).json();
  const components: Component[] = archive.projects[0].components;
  const view = (c: Component, row: number, key: string, face = back) => <div className="cell" key={key} style={{ width: c.width * scale, height: c.height * scale }}>
    <div style={{ transform: `scale(${scale})` }}><ComponentView component={c} components={components} row={row} back={face} /></div>
  </div>;
  const root = createRoot(document.getElementById('root')!);
  if (params.has('pairs')) {
    // Each joined action next to a supporting action of its slot's rarity, as they sit in the action grid.
    const joinedAll = components.filter(c => c.id.endsWith('-joined-actions')), faction = params.get('pairs');
    const joined = joinedAll.find(c => faction && c.id === `sc-${faction}-joined-actions`) ?? joinedAll[0];
    const supportAll = components.filter(c => c.id.endsWith('-supports'));
    const support = supportAll.find(c => c.id !== joined.id.replace('-joined-actions', '-supports')) ?? supportAll[0];
    root.render(<div className="grid">{joined.rows.map((r, i) => {
      const match = Math.max(0, support.rows.findIndex(s => s.rarity === r.slot));
      return <div key={i} style={{ display: 'flex' }}>{view(joined, i, 'a', false)}{view(support, match, 's', false)}</div>;
    })}</div>);
    return;
  }
  const shown = components.filter(c => c.id.includes(filter) && c.kind !== 'texture' && c.kind !== 'font');
  root.render(<div className="grid">
    {shown.map(c => <Fragment key={c.id}>
      <h2>{c.name}</h2>
      {(back ? [{}] : c.rows.length ? c.rows : [{}]).map((_, row) => view(c, row, `${c.id}-${row}`))}
    </Fragment>)}
  </div>);
}
void main();
