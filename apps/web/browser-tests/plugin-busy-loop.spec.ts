import { test } from '@playwright/test';
import { frameOnPdf, openFrame, tidyFrame } from './frames';
import { workerTimeout } from './plugins';
import { signInOncePerFile } from './stack';

// The accepted limit of sandboxed plugin frames, recorded, never judged: on a stack whose plugins
// folder holds the test-only "Busy loop" (not official), as `pnpm smoke`'s does
// (scripts/smoke-frame-plugins.ts), its section keeps its frame busy for 6 seconds. A frame served
// from our own site may share our page's process on some browsers, so a real busy loop can freeze
// the whole page (the admin then turns the plugin off). The test notes whether our page still
// answered meanwhile and whether the "isn't responding" grey-out showed, as a Playwright note and
// a "Busy loop note:" line in the smoke log. It always passes and is not a security check. Runs
// before the upload tests (files run in name order), which start from an organization with no
// documents, so it deletes its document for good and uninstalls Busy loop through the api.

signInOncePerFile();

const busyLoop = { name: 'busy-loop', displayName: 'Busy loop' };

const title = 'Busy loop sample';

/** Resolves `false` after `ms` ms, for racing something that may never come. */
const after = (ms: number) =>
  new Promise<false>((resolve) => {
    setTimeout(() => {
      resolve(false);
    }, ms);
  });

test('Busy loop: while a sandboxed section is stuck for 6 seconds, notes whether our page still answers and whether the grey-out shows (always passes)', async ({
  page,
}) => {
  test.setTimeout(2 * workerTimeout);
  const id = await frameOnPdf(page.request, busyLoop, title);
  let note: string;
  try {
    const frame = await openFrame(page, title, busyLoop);
    await frame.getByRole('button', { name: 'Start busy loop' }).click();
    // The loop starts 300 ms after the click.
    await after(1000);

    const asked = Date.now();
    const answered = await Promise.race([page.evaluate(() => true), after(4000)]);
    const answerMs = Date.now() - asked;
    const greyedOut = await page
      .getByText(/Busy loop isn.t responding/)
      .first()
      .waitFor({ timeout: 5000 })
      .then(
        () => true,
        () => false,
      );
    const ended = await frame
      .getByText('Loop done')
      .waitFor({ timeout: 20_000 })
      .then(
        () => true,
        () => false,
      );

    note = [
      answered
        ? `our page answered within ${String(answerMs)} ms during the frame's 6 s loop`
        : 'our page did not answer within 4 s during the frame’s 6 s loop',
      `the "isn't responding" grey-out ${greyedOut ? 'showed' : 'did not show'}`,
      `the loop ${ended ? 'ended' : 'did not end within 20 s'}`,
    ].join('; ');
  } catch (error) {
    // A record, not a check: what went wrong is the note.
    note = `the loop couldn't be watched: ${String(error)}`;
  } finally {
    await tidyFrame(page.request, busyLoop, id).catch((error: unknown) => {
      console.log(`Busy loop note: tidying up failed: ${String(error)}`);
    });
  }
  test.info().annotations.push({ type: 'Busy loop', description: note });
  console.log(`Busy loop note: ${note}`);
});
