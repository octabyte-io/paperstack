// What the browser tests share about folders at the top: making one and deleting it again.
import { expect, type Page } from '@playwright/test';
import { clickUntil } from './click-until';

const tree = (page: Page) => page.getByRole('navigation', { name: 'Folders' });

/** Makes the folder `name` at the top through New ▾, opens it, and answers its page's address. */
export async function openNewTopFolder(page: Page, name: string): Promise<string> {
  await page.goto('/');
  await clickUntil(
    page.getByRole('button', { name: 'New', exact: true }),
    page.getByRole('menuitem', { name: 'New folder' }),
  );
  await page.getByRole('menuitem', { name: 'New folder' }).click();
  const dialog = page.getByRole('dialog', { name: 'New folder' });
  await dialog.getByRole('textbox', { name: 'Name' }).fill(name);
  await dialog.getByRole('button', { name: 'Create' }).click();
  await expect(dialog).toHaveCount(0);
  await tree(page).getByRole('link', { name, exact: true }).click();
  await expect(page.getByRole('heading', { name, level: 1 })).toBeVisible();
  return page.url();
}

/** Deletes the top folder `name` from its ⋯ menu in the tree, trashing what it holds. */
export async function deleteTopFolder(page: Page, name: string): Promise<void> {
  await page.goto('/');
  await tree(page)
    .getByRole('button', { name: `More actions for ${name}`, exact: true })
    .click();
  await page.getByRole('menuitem', { name: 'Delete' }).click();
  const confirm = page.getByRole('alertdialog', { name: `Delete folder '${name}'?` });
  await confirm.getByRole('button', { name: 'Delete' }).click();
  await expect(confirm).toHaveCount(0);
  await expect(tree(page).getByRole('link', { name, exact: true })).toHaveCount(0);
}
