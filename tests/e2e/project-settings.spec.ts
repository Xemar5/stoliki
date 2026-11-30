import { expect, test } from '@playwright/test';
import { chooseHeader } from './headerMenus';

test('project settings change the name, description, icon and the table\'s and scripts\' settings, from the table or from Home', async ({ page }) => {
  await page.goto('/');
  // From the Table tab's All settings (and Actions → Project settings).
  await page.getByRole('button', { name: 'Table', exact: true }).click();
  await page.getByRole('button', { name: 'All settings' }).click();
  const dialog = page.getByRole('dialog', { name: 'Project settings' });
  await expect(dialog.getByRole('group', { name: 'Project status' })).toBeVisible();
  await dialog.getByRole('textbox', { name: 'Project name', exact: true }).fill('Forest night');
  await dialog.getByRole('textbox', { name: 'Description', exact: true }).fill('By moonlight.');
  await dialog.getByRole('checkbox', { name: /^Player hands/ }).uncheck({ force: true });
  await dialog.getByRole('checkbox', { name: /^Turn tracker/ }).check({ force: true });
  await dialog.getByRole('button', { name: 'Save changes' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.locator('.project-heading h1')).toHaveText('Forest night');
  // The Table tab shows the same settings.
  await expect(page.getByRole('checkbox', { name: /^Player hands/ })).not.toBeChecked();
  await expect(page.getByRole('checkbox', { name: /^Turn tracker/ })).toBeChecked();
  await expect(page.locator('.turn-tracker')).toBeVisible();

  // Reopened, it shows what was saved; Cancel changes nothing.
  await chooseHeader(page, 'Project settings');
  await expect(dialog.getByRole('textbox', { name: 'Description', exact: true })).toHaveValue('By moonlight.');
  await expect(dialog.getByRole('checkbox', { name: /^Player hands/ })).not.toBeChecked();
  await dialog.getByRole('textbox', { name: 'Project name', exact: true }).fill('Not this');
  await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(page.locator('.project-heading h1')).toHaveText('Forest night');

  // Home's pencil opens the same settings, for the project whether or not it's loaded.
  await page.getByRole('link', { name: 'Tablecraft home' }).click();
  const card = page.locator('.home-project').filter({ hasText: 'Forest night' });
  await expect(card.locator('.home-project-description')).toHaveText('By moonlight.');
  await page.getByRole('button', { name: 'Edit project Forest night', exact: true }).click();
  await expect(dialog.getByRole('checkbox', { name: /^Turn tracker/ })).toBeChecked();
  await dialog.getByRole('checkbox', { name: /^Player hands/ }).check({ force: true });
  await dialog.getByRole('radio', { name: 'Icon: Botanical artwork' }).check();
  await dialog.getByRole('button', { name: 'Save changes' }).click();
  await expect(card.locator('.home-project-square-icon')).toHaveCount(1);
  await page.getByRole('button', { name: 'Continue project Forest night', exact: true }).click();
  await page.getByRole('button', { name: 'Table', exact: true }).click();
  await expect(page.getByRole('checkbox', { name: /^Player hands/ })).toBeChecked();
});
