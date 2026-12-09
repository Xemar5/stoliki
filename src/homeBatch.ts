import type { Project } from './domain';

/**
 * Home's actions on several projects or files at once: importing several ZIPs in an order the player sets, and exporting or
 * deleting the projects selected on Home. Pure, so the order, names and messages are unit-tested.
 */

/** How one file of a several-file import went: `importing` while it's being read, then what it imported or why it failed. */
export type ImportOutcome = { state: 'importing' } | { state: 'done' | 'failed'; message: string };

/** The list with the item at `from` moved to `to` (both clamped to the list), as a new array. */
export function moved<T>(items: readonly T[], from: number, to: number): T[] {
  const next = [...items];
  if (from < 0 || from >= next.length) return next;
  const [item] = next.splice(from, 1);
  next.splice(Math.max(0, Math.min(next.length, to)), 0, item);
  return next;
}

/**
 * Where a row being dragged up or down a list belongs: after every other row whose middle is above the dragged row's
 * (`midpoints` are the other rows', top to bottom, without the dragged one).
 */
export const dropIndex = (midpoints: readonly number[], middle: number) => midpoints.filter(mid => mid < middle).length;

/** The toast once several files have been imported: how many were, and which failed (their rows in the window say why). */
export function importSummary(total: number, failed: readonly string[]) {
  if (!failed.length) return `Imported ${total} file${total === 1 ? '' : 's'}.`;
  const imported = total - failed.length;
  return `Imported ${imported} of ${total} files. ${failed.length === 1 ? `${failed[0]} couldn’t be imported` : `${failed.length} couldn’t be imported: ${failed.join(', ')}`}; the import window says why.`;
}

/** The name of the ZIP that exports the selected projects: one keeps its own name, several say how many. */
export const selectionZipName = (projects: readonly Pick<Project, 'name'>[]) =>
  projects.length === 1 ? `${projects[0].name}.stoliki.zip` : `${projects.length} projects.stoliki.zip`;

/**
 * Which of the selected projects Delete selected removes: all but the open one (loaded, loading, or live), which can only
 * be deleted once it's closed, as a single project's delete. `kept` is that one, when it's selected.
 */
export function selectionToDelete<P extends { id: string }>(selected: readonly P[], openId?: string) {
  return { deleting: selected.filter(project => project.id !== openId), kept: selected.find(project => project.id === openId) };
}

