// Picking files through a button that opens the browser's file picker.
import type { FileChooser, Locator } from '@playwright/test';

/**
 * Clicks `button` and gives `files` to the file picker it opens. A click before the page has
 * hydrated opens no picker yet (likely on a busy machine), so click again until one opens.
 */
export async function chooseFiles(
  button: Locator,
  files: Parameters<FileChooser['setFiles']>[0],
): Promise<void> {
  const page = button.page();
  for (let tries = 1; ; tries += 1) {
    const opening = page.waitForEvent('filechooser', { timeout: 3000 });
    await button.click();
    const chooser = await opening.catch((error: unknown) => {
      if (tries >= 10) throw error;
      return undefined;
    });
    if (chooser) {
      await chooser.setFiles(files);
      return;
    }
  }
}
