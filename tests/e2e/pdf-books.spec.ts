import { expect, test } from '@playwright/test';
import { samplePdf } from '../pdf-fixture';

test('a PDF imports as a book that shows its pages, and image layers pick a PDF page', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Add component', exact: true }).click();
  await page.getByRole('dialog').getByRole('tab', { name: 'Predefined', exact: true }).click();
  await expect(page.getByRole('dialog').getByRole('button', { name: /^PDF book Import/ })).toBeVisible();
  await page.locator('input[data-import="pdf-book"]').setInputFiles({ name: 'Rules.pdf', mimeType: 'application/pdf', buffer: Buffer.from(samplePdf(3)) });
  await expect(page.getByText('Imported Rules.pdf as a book of 3 pages.')).toBeVisible();
  // The designer opens the book; its page layer draws the PDF's page into a picture.
  const picture = page.locator('.designer-canvas, .canvas-area').locator('.node-image img').first();
  await expect(picture).toHaveAttribute('src', /^blob:/, { timeout: 15000 });
  const stored = await page.evaluate(() => JSON.parse(tablecraftStorage!.getItem('tablecraft.workspace.v1')!).projects[0].components
    .filter((component: { name: string }) => component.name.startsWith('Rules')));
  expect(stored.map((component: { kind: string }) => component.kind).sort()).toEqual(['book', 'texture']);
  // The page layer's inspector offers the PDF page, bound to the row.
  await page.getByRole('button', { name: /^Page/ }).first().click();
  await expect(page.getByRole('textbox', { name: 'PDF page', exact: true })).toHaveValue('{{page}}');
});
