import { applyCommand, type Project } from './domain';

export interface StackPlan {
  /**
   * Units (a stack's id, or a lone piece's id) in selection order; the first ends up at the bottom of the merged stack.
   * Cards in the actor's hand are lone units too, beside at least one table piece.
   */
  units: string[];
  /** Why the selection cannot be stacked, if it cannot. */
  error?: string;
}

/**
 * Describes how stacking the current selection would order its pieces, or undefined for fewer than two units, for no
 * table piece, or for a card in someone else's hand.
 */
export function stackPlan(project: Project, selected: string[], actor?: string): StackPlan | undefined {
  const units: string[] = [];
  let onTable = false;
  for (const id of selected) {
    const item = project.instances.find(i => i.id === id);
    // Cards in your own hand stack with table pieces too (each its own unit); anyone else's cards don't.
    if (!item || (item.holder && item.holder !== actor)) return undefined;
    if (!item.holder) onTable = true;
    const unit = item.stack ?? item.id;
    if (!units.includes(unit)) units.push(unit);
  }
  if (units.length < 2 || !onTable) return undefined;
  try {
    applyCommand(project, { type: 'stack', ids: selected, stackId: 'stack-order-preview' }, actor);
    return { units };
  } catch (error) {
    return { units, error: error instanceof Error ? error.message : 'These pieces cannot be stacked.' };
  }
}

/** Which hamburger line marks where a unit lands: the first selected at the bottom, the last on top, the rest in between. */
export function stackSlot(index: number, count: number): 'bottom' | 'middle' | 'top' {
  return index === 0 ? 'bottom' : index === count - 1 ? 'top' : 'middle';
}
