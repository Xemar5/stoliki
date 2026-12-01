import { isPlaceable, type Component } from './domain';
import { variantLabels } from './csv';
import { SearchSelect } from './SearchSelect';
import { Toggle } from './ui';

/**
 * A bag's settings in the designer's Behavior tab: whether it is infinite, and the piece (a component's variant) an
 * infinite bag hands out. On the table a bag always shows its own art and how many pieces it holds (∞ when infinite).
 */
export function BagSettings({ component, components, onChange }: { component: Component; components: Component[]; onChange: (bag: Component['bag']) => void }) {
  // Bags hold stackable pieces only, like any stack.
  const pieces = components.filter(item => isPlaceable(item) && item.stackable && item.id !== component.id);
  const infinite = component.bag?.infinite;
  const template = infinite && components.find(item => item.id === infinite.componentId);
  const variants = template && template.rows.length > 1 ? variantLabels(template.csv, template.rows) : [];
  return <div className="inspector-section"><h3>Bag</h3>
    <p className="help-text">Drag the bag from the library onto the table, then drop pieces on it to put them in (stackable ones, like any stack): the table always shows the bag (and how many it holds), and taking from it (drag or draw) takes a random piece.</p>
    <Toggle label="Infinite" description={pieces.length ? 'Always holds one copy of a piece: taking it leaves another, and copies put back disappear' : 'Make a stackable piece first: an infinite bag hands out copies of one'}
      checked={!!infinite} disabled={!pieces.length && !infinite}
      onChange={on => onChange(on ? { infinite: { componentId: pieces[0].id, row: 0 } } : undefined)} />
    {infinite && <>
      <SearchSelect label="Hands out" value={infinite.componentId} placeholder="Choose a component"
        options={pieces.map(item => ({ value: item.id, label: item.name, detail: item.kind }))}
        onChange={componentId => onChange({ infinite: { componentId, row: 0 } })} />
      {variants.length > 0 && <SearchSelect label="Variant" value={String(infinite.row)} options={variants.map((label, index) => ({ value: String(index), label }))}
        onChange={row => onChange({ infinite: { ...infinite, row: Number(row) } })} />}
    </>}
  </div>;
}
