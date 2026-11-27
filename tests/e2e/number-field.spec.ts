import { expect, test, type Locator } from '@playwright/test';

const centre = async (locator: Locator) => {
  const box = (await locator.boundingBox())!;
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
};

test('dragging a number scrubs it without selecting its text, and its arrows step, repeat while held and scrub when dragged', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Edit Spirit cards', exact: true }).click();
  await page.getByRole('button', { name: 'Add text', exact: true }).click();
  const x = page.getByRole('spinbutton', { name: 'X', exact: true });
  const value = async () => Number(await x.inputValue());
  const html = page.locator('html');
  const selection = () => page.evaluate(() => window.getSelection()?.toString() ?? '');

  // Dragging the number leaves the field (nothing selected) and shows the drag cursor until it's let go.
  let before = await value();
  const text = await x.boundingBox().then(box => ({ x: box!.x + 15, y: box!.y + box!.height / 2 }));
  await page.mouse.move(text.x, text.y);
  await page.mouse.down();
  await page.mouse.move(text.x, text.y - 20, { steps: 5 });
  await expect(html).toHaveClass(/number-scrubbing/);
  expect(await page.evaluate(() => getComputedStyle(document.body).cursor)).toBe('ns-resize');
  await expect(x).not.toBeFocused();
  expect(await selection()).toBe('');
  await page.mouse.up();
  await expect(html).not.toHaveClass(/number-scrubbing/);
  await expect(x).toHaveValue(String(before + 5));
  await expect(x).not.toBeFocused();
  expect(await selection()).toBe('');
  // A click that doesn't move goes into the text to type, as before.
  await x.click();
  await expect(x).toBeFocused();
  await x.blur();

  // The arrows: a click steps once, without going into the text.
  const steps = page.locator('.number-input', { has: x }).locator('.number-step');
  const up = await centre(steps.first()), down = await centre(steps.last());
  before = await value();
  await page.mouse.move(up.x, up.y);
  await page.mouse.down();
  await page.mouse.up();
  await expect(x).toHaveValue(String(before + 1));
  await expect(x).not.toBeFocused();
  // Held still, an arrow keeps stepping until it's let go.
  before = await value();
  await page.mouse.down();
  await page.waitForTimeout(900);
  await page.mouse.up();
  const held = await value();
  expect(held).toBeGreaterThan(before + 3);
  await page.waitForTimeout(300);
  await expect(x).toHaveValue(String(held));
  // However many steps it took, a press is one undo step.
  const undo = page.getByRole('button', { name: 'Undo design edit' });
  await undo.click();
  await expect(x).toHaveValue(String(before));
  // Dragged, an arrow scrubs like the number does, from the value it was pressed at.
  before = await value();
  await page.mouse.move(down.x, down.y);
  await page.mouse.down();
  await expect(x).toHaveValue(String(before - 1));
  await page.mouse.move(down.x, down.y + 20, { steps: 5 });
  await expect(html).toHaveClass(/number-scrubbing/);
  await page.waitForTimeout(600);
  await page.mouse.up();
  await expect(x).toHaveValue(String(before - 5));
  await expect(html).not.toHaveClass(/number-scrubbing/);
  await expect(x).not.toBeFocused();
  await undo.click();
  await expect(x).toHaveValue(String(before));
});
