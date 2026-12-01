import type { Page } from '@playwright/test';

/** A component's card in the playground's library: dragging it onto the table places a piece (clicking doesn't). */
export const libraryCard = (page: Page, name: string) => page.getByRole('button', { name: `Drag ${name} onto the table`, exact: true });

/** Places a piece of a component by dragging its library card onto the middle of the table. */
export const spawnFromLibrary = (page: Page, name: string) => libraryCard(page, name).dragTo(page.locator('.table-viewport'));
