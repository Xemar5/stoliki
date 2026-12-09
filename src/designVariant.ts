import { visibleBack, type Component, type Instance } from './domain';

/**
 * A variant of a component as a piece shows it: its face and its data row (a card's back, a token's row, a book's page,
 * a die's face). **Edit design** opens the designer on the selected piece's (see Playground and App's `edit`).
 */
export type DesignVariant = { face: 'front' | 'back'; row: number };

/** The variant a piece shows: its back when it's turned over (and its component can be), and its row. */
export function pieceVariant(piece: Pick<Instance, 'flipped' | 'stack' | 'stackReversed' | 'row'>, component: Pick<Component, 'flippable'>): DesignVariant {
  return { face: visibleBack(piece) && component.flippable ? 'back' : 'front', row: piece.row };
}

/** Where the designer starts for a component: the variant asked for, its row kept within the component's rows. */
export function startVariant(component: Pick<Component, 'rows'>, variant?: DesignVariant): DesignVariant {
  return { face: variant?.face ?? 'front', row: Math.max(0, Math.min(variant?.row ?? 0, component.rows.length - 1)) };
}
