import { EMPTY_BEHAVIOR_KEYS, componentOfPiece, componentTags, type Command, type EmptyBehavior, type Instance, type Project } from './domain';
import { componentGridTags } from './grids';
import { familyOf } from './pieceFamilies';
import { TagListField } from './TagEditors';
import { normalizeTags } from './tags';
import { Field, NumberField, Toggle } from './ui';

/**
 * The Selection tab's settings for what pieces hold (see src/pieceFamilies.ts): whether each is one piece with what it
 * holds (Combine content, off by default) and whether what it holds follows it. For empty pieces, whether a box
 * selection catches them (off by default). For one empty piece, also its name and its Behavior-tab settings: copied
 * from one of the pieces it holds (the topmost, unless one is chosen; a blank component's while it holds none), or its own.
 */
export function PieceFamilySettings({ project: p, pieces, disabled, dispatch }: {
  project: Project; pieces: Instance[]; disabled: boolean; dispatch: (command: Command) => Promise<boolean> | void;
}) {
  if (!pieces.length) return null;
  const ids = pieces.map(item => item.id);
  const empty = pieces.length === 1 && pieces[0].empty ? pieces[0] : undefined;
  const combined = pieces.every(item => item.combine), follows = pieces.every(item => item.follow !== false);
  const empties = pieces.every(item => item.empty), boxed = pieces.every(item => item.empty?.boxSelect);
  return <div className="piece-family-settings">
    {empty && <EmptyName key={empty.id} item={empty} disabled={disabled} dispatch={dispatch} />}
    {empties && <Toggle label="Box selection picks it" description="A box drawn over the table picks the empty piece too, not only what it holds. A combined one is always picked"
      checked={boxed} disabled={disabled} onChange={boxSelect => void dispatch({ type: 'pieceFamily', ids, boxSelect })} />}
    <Toggle label="Combine content" description="What it holds is one piece with it: clicking any of it picks it, and it goes into hands, stacks and bags as one piece"
      checked={combined} disabled={disabled} onChange={combine => void dispatch({ type: 'pieceFamily', ids, combine })} />
    <Toggle label="Content follows it" description="What it holds moves, turns, flips and scales with it, and goes along out of sight into hands and stacks"
      checked={follows} disabled={disabled} onChange={follow => void dispatch({ type: 'pieceFamily', ids, follow })} />
    {empty && <EmptyBehaviorSettings project={p} item={empty} disabled={disabled} dispatch={dispatch} />}
  </div>;
}

function EmptyName({ item, disabled, dispatch }: { item: Instance; disabled: boolean; dispatch: (command: Command) => Promise<boolean> | void }) {
  const name = item.empty!.name;
  return <label className="field"><span>Empty piece name</span><input aria-label="Empty piece name" defaultValue={name} maxLength={100} disabled={disabled}
    onBlur={event => { const next = event.target.value.trim(); if (next && next !== name) void dispatch({ type: 'renameEmpty', id: item.id, name: next }); else event.target.value = name; }}
    onKeyDown={event => { event.stopPropagation(); if (event.key === 'Enter') event.currentTarget.blur(); else if (event.key === 'Escape') { event.currentTarget.value = name; event.currentTarget.blur(); } }} /></label>;
}

/** An empty piece's Behavior-tab settings: copied from a piece it holds, or its own (see emptyPieceComponent). */
function EmptyBehaviorSettings({ project: p, item, disabled, dispatch }: { project: Project; item: Instance; disabled: boolean; dispatch: (command: Command) => Promise<boolean> | void }) {
  const own = item.empty!.behavior;
  // What it does now (its own settings over a blank component's, or its reference's): the starting point for its own.
  const current = componentOfPiece(p, item);
  const family = familyOf(p.instances);
  // The pieces it holds, topmost first (held ones too, and what it carries while it's in a hand or a stack), a stack
  // once (its top piece, which the stack goes by).
  const all = [...[...family.children.get(item.id) ?? []].reverse(), ...[...item.carried ?? []].filter(part => part.parent === item.id).reverse() as Instance[]];
  const stackTop = new Map<string, Instance>();
  for (const child of all) {
    const known = child.stack && stackTop.get(child.stack);
    if (child.stack && (!known || (child.stackReversed ? child.order < known.order : child.order > known.order))) stackTop.set(child.stack, child);
  }
  const stackSize = (child: Instance) => child.stack ? all.filter(other => other.stack === child.stack).length : 1;
  const children = all.filter(child => !child.stack || stackTop.get(child.stack) === child);
  const nameOf = (child: Instance) => child.empty ? child.empty.name : p.components.find(component => component.id === child.componentId)?.name ?? 'Piece';
  const counts = new Map<string, number>(), seen = new Map<string, number>();
  children.forEach(child => counts.set(nameOf(child), (counts.get(nameOf(child)) ?? 0) + 1));
  const labelOf = (child: Instance) => {
    const name = nameOf(child);
    if ((counts.get(name) ?? 0) < 2) return name;
    const index = (seen.get(name) ?? 0) + 1;
    seen.set(name, index);
    return `${name} ${index}`;
  };
  // The piece it copies, by its stack's top piece when it's in one.
  const reference = all.find(child => child.id === item.empty!.reference);
  const chosen = reference ? (reference.stack ? stackTop.get(reference.stack)!.id : reference.id) : '';
  const options = children.map(child => ({ id: child.id, label: `${labelOf(child)}${stackSize(child) > 1 ? ` (stack of ${stackSize(child)})` : ''}` }));
  const start = (): EmptyBehavior => Object.fromEntries(EMPTY_BEHAVIOR_KEYS.flatMap(key => current?.[key] === undefined ? [] : [[key, current[key]]])) as EmptyBehavior;
  const set = (patch: EmptyBehavior) => void dispatch({ type: 'emptyBehavior', id: item.id, behavior: { ...own ?? start(), ...patch } });
  const b = { ...current, ...own };
  const stackTags = own ? normalizeTags(own.stackTags ?? []) : current ? componentTags(current) : [];
  const gridTags = own ? own.gridTags ?? [] : current ? componentGridTags(current) : [];
  return <div className="empty-behavior">
    <Field label="Behavior"><select aria-label="Empty piece behavior" value={own ? 'own' : 'copy'} disabled={disabled}
      onChange={event => void dispatch({ type: 'emptyBehavior', id: item.id, behavior: event.target.value === 'own' ? start() : null })}>
      <option value="copy">Copy a piece it holds</option>
      <option value="own">Its own settings</option>
    </select></Field>
    {!own ? <>
      <Field label="Copy settings from"><select aria-label="Copy settings from" value={chosen} disabled={disabled || !options.length}
        onChange={event => void dispatch({ type: 'emptyBehavior', id: item.id, reference: event.target.value || null })}>
        <option value="">{options.length ? `Topmost piece it holds (${options[0].label})` : 'A blank component (it holds nothing yet)'}</option>
        {options.map(option => <option key={option.id} value={option.id}>{option.label}</option>)}
      </select></Field>
      <p className="help-text">It flips, stacks, goes into hands and snaps as that piece does, as if it were a new component with the same Behavior settings.</p>
    </> : <>
      <Toggle label="Flippable" checked={!!b.flippable} disabled={disabled} onChange={flippable => set({ flippable })} />
      <Toggle label="Can be put in hand" checked={!!b.hand} disabled={disabled} onChange={hand => set({ hand })} />
      <Toggle label="Hide front in hand" description="Only the holder sees the front" checked={!!b.hideInHand} disabled={disabled || !b.hand} onChange={hideInHand => set({ hideInHand })} />
      <Toggle label="Can be stacked" checked={!!b.stackable} disabled={disabled} onChange={stackable => set({ stackable })} />
      {b.stackable && <TagListField collapsible="empty-stack-tags" label="Stack tags" tags={stackTags} disabled={disabled}
        suggestions={normalizeTags(p.components.flatMap(componentTags)).sort((x, y) => x.localeCompare(y))}
        hint="Pieces with a stack tag in common can stack. Without tags it stacks with anything." onChange={tags => set({ stackTags: tags })} />}
      <Toggle label="Shufflable" checked={!!b.shufflable} disabled={disabled || !b.stackable} onChange={shufflable => set({ shufflable })} />
      <Toggle label="Preview when locked" description="Show the hover preview even while it's locked" checked={!!b.previewWhenLocked} disabled={disabled} onChange={previewWhenLocked => set({ previewWhenLocked })} />
      <NumberField deferred label="Rotation step (°)" value={b.rotationStep ?? 90} min={1} max={180} onChange={rotationStep => set({ rotationStep })} />
      <Toggle label="Can snap to grids" description="It snaps to the table's grids when dropped" checked={b.snapToGrid !== false} disabled={disabled} onChange={snapToGrid => set({ snapToGrid })} />
      {b.snapToGrid !== false && <TagListField collapsible="empty-grid-tags" label="Grid tags" tags={gridTags} disabled={disabled}
        suggestions={normalizeTags(p.components.flatMap(componentGridTags)).sort((x, y) => x.localeCompare(y))}
        hint="Each grid's filter decides by these tags whether it snaps to it. Without grid tags, it snaps to every grid." onChange={tags => set({ gridTags: tags.length ? tags : undefined })} />}
    </>}
  </div>;
}
