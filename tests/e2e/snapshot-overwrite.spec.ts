import { expect, test, type Page } from '@playwright/test';
import { chooseHeader } from './headerMenus';

// No saved projects (so Wildwood is the workspace), but a completed profile so the first-launch settings stay closed.
test.use({ storageState: { cookies: [], origins: [{ origin: 'http://127.0.0.1:5173', localStorage: [{ name: 'tablecraft.settings.v1', value: JSON.stringify({ name: 'Tester', onboarded: true }) }] }] } });

const tokens = (page: Page) => page.locator('.table-viewport').getByRole('button', { name: 'Amber token', exact: true });

test('Save overwrites a snapshot of the drafts or of the session being played, and Load clones sessions', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Load project Wildwood', exact: true }).click();
  const count = await tokens(page).count();
  await page.getByRole('button', { name: 'Spawn Amber token', exact: true }).click();

  // Overwriting a draft starts at the snapshot the table was loaded from, under its own name.
  await chooseHeader(page, 'Save');
  const save = page.getByRole('dialog', { name: 'Save' });
  const mode = save.getByRole('group', { name: 'Save as' });
  await mode.getByRole('button', { name: 'Overwrite' }).click();
  await expect(save.getByRole('radio', { name: 'Overwrite Wildwood - initial state' })).toBeChecked();
  await expect(save.getByLabel('Snapshot name')).toHaveValue('Wildwood - initial state');
  await expect(save).toContainText('Only draft snapshots can be overwritten from here.');
  await save.getByLabel('Snapshot name').fill('With a token');
  await save.getByRole('button', { name: 'Overwrite snapshot', exact: true }).click();
  await expect(page.getByText('Overwrote “Wildwood - initial state” with “With a token” in the drafts.')).toBeVisible();
  await chooseHeader(page, 'Load');
  const drafts = page.getByRole('region', { name: 'Draft snapshots' });
  await expect(drafts.locator('.history-snapshot')).toHaveCount(1);
  await expect(drafts.locator('.history-snapshot')).toContainText('With a token');
  await expect(drafts.locator('.history-snapshot')).toContainText('Loaded');

  // Finished, the base can't be overwritten outside a session.
  await page.getByRole('button', { name: 'Close dialog', exact: true }).click();
  await chooseHeader(page, 'Save');
  await save.getByLabel('Snapshot name').fill('Spare draft');
  await save.getByRole('button', { name: 'Save snapshot', exact: true }).click();
  await chooseHeader(page, 'Load');
  await drafts.locator('.history-snapshot').filter({ hasText: 'With a token' }).getByRole('button', { name: 'Load snapshot With a token' }).click();
  // The status is set in Save: finished, with With a token as the base (it applies at once, without saving).
  await chooseHeader(page, 'Save');
  const status = save.getByRole('group', { name: 'Project status' });
  await status.getByRole('button', { name: 'Finished' }).click();
  await status.getByLabel('Base snapshot').selectOption({ label: 'With a token' });
  await save.getByRole('button', { name: 'Cancel', exact: true }).click();
  await chooseHeader(page, 'Save');
  await mode.getByRole('button', { name: 'Overwrite' }).click();
  await expect(save.getByRole('radio', { name: 'Overwrite With a token' })).toBeDisabled();
  await expect(save.getByRole('radio', { name: 'Overwrite Spare draft' })).toBeChecked();
  await save.getByRole('button', { name: 'Cancel', exact: true }).click();

  // In a session, only that session's snapshots are offered.
  await chooseHeader(page, 'Close project');
  await page.getByRole('button', { name: 'Load project Wildwood', exact: true }).click();
  const chooser = page.getByRole('dialog', { name: 'Play Wildwood' });
  await chooser.getByRole('textbox', { name: 'Session name' }).fill('Friday');
  await chooser.getByRole('button', { name: 'Start a new game', exact: true }).click();
  await expect(tokens(page)).toHaveCount(count + 1);
  await page.getByRole('button', { name: 'Spawn Amber token', exact: true }).click();
  await chooseHeader(page, 'Save');
  await save.getByLabel('Snapshot name').fill('Turn one');
  await save.getByRole('button', { name: 'Save snapshot', exact: true }).click();
  await page.getByRole('button', { name: 'Spawn Amber token', exact: true }).click();
  await chooseHeader(page, 'Save');
  await mode.getByRole('button', { name: 'Overwrite' }).click();
  await expect(save.getByRole('radio')).toHaveCount(2);
  await expect(save.getByRole('radio', { name: 'Overwrite Turn one' })).toBeChecked();
  await expect(save.getByRole('radio', { name: 'Overwrite Start' })).toBeEnabled();
  await expect(save.getByRole('radio', { name: 'Overwrite Spare draft' })).toHaveCount(0);
  await expect(save).toContainText('Replaces Turn one in the session Friday');
  await save.getByRole('button', { name: 'Overwrite snapshot', exact: true }).click();
  await expect(page.getByText('Overwrote “Turn one” in Friday.')).toBeVisible();

  // Cloning asks for the copy's name, copies the snapshots and leaves the original alone.
  await chooseHeader(page, 'Load');
  const sessions = page.getByRole('region', { name: 'Sessions' });
  await expect(sessions).toContainText('2 snapshots');
  await sessions.getByRole('button', { name: 'Clone session Friday', exact: true }).click();
  const clone = sessions.getByRole('group', { name: 'Clone Friday' });
  await expect(clone.getByRole('textbox', { name: 'Session name' })).toHaveValue('Friday (copy)');
  await expect(clone).toContainText('Changes on the table since your last save aren’t copied');
  await clone.getByRole('textbox', { name: 'Session name' }).fill('Friday, other line');
  await clone.getByRole('button', { name: 'Clone session', exact: true }).click();
  await expect(page.getByText('Cloned Friday as Friday, other line.')).toBeVisible();
  await expect(sessions.locator('.history-session')).toHaveCount(2);
  await expect(sessions.locator('.history-session').first()).toContainText('Friday, other line');
  await expect(sessions.locator('.history-session').first()).toContainText('2 snapshots');
  await sessions.getByRole('button', { name: 'Continue session Friday, other line', exact: true }).click();
  await expect(page.locator('.project-heading')).toContainText('Session · Friday, other line');
  await expect(tokens(page)).toHaveCount(count + 3);
});
