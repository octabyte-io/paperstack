// OCR's Auto OCR setting, on the SDK's test environment with the real `tesseract`: while it is off,
// nothing new is read on its own (each new document ends "Skipped · Auto OCR was off"), while every
// read a person asks for still reads, in the languages saved as it starts.
import type { PluginJobCode } from '@octabyte-io/paperstack-plugin-sdk';
import { germanLetterJpg, receiptPicture } from '@paperstack/config/test-files';
import { describe, expect, it } from 'vitest';

import { found, pluginTextsOf, runOcr, slow, startOcr, statusOf, upload } from '../testing/ocr.js';
import { expectTesseract } from '../testing/tesseract.js';

await expectTesseract();

const autoOcrOff = { languages: ['eng'], autoOcr: false };

describe('OCR with Auto OCR off', slow, () => {
  it('leaves a new document Skipped, Auto OCR was off, starting no run and handing nothing in', async () => {
    await using ps = await startOcr({ settings: autoOcrOff });
    const id = await upload(ps, await receiptPicture('png'), 'receipt.png', 'image/png');

    await ps.settle();

    expect(await statusOf(ps, id)).toMatchObject({
      status: 'skipped',
      reason: 'auto_ocr_off',
      canRun: true,
      hasText: false,
    });
    expect(ps.jobRuns()).toEqual([]);
    expect(await pluginTextsOf(ps, id)).toEqual([]);
    expect(await found(ps, 'Starbucks')).toEqual([]);
  });

  it('still reads on Run OCR, in the languages saved now', async () => {
    await using ps = await startOcr({ settings: autoOcrOff });
    const id = await upload(ps, await germanLetterJpg(), 'brief.jpg', 'image/jpeg');
    await ps.settle();
    await ps.plugin.saveSettings({ languages: ['deu', 'eng'], autoOcr: false });

    expect(await runOcr(ps, id)).toMatchObject({ status: 'waiting', asked: true });
    await ps.settle();

    expect(await statusOf(ps, id)).toMatchObject({ status: 'done', languages: ['eng', 'deu'] });
    expect(await found(ps, 'Größe')).toEqual([id]);
  });

  it('still reads an asked-for read waiting when it is switched off', async () => {
    await using ps = await startOcr({ settings: autoOcrOff });
    const id = await upload(ps, await receiptPicture('png'), 'receipt.png', 'image/png');
    await ps.settle();
    await runOcr(ps, id);
    await ps.plugin.saveSettings(autoOcrOff);

    await ps.settle();

    expect(await statusOf(ps, id)).toMatchObject({ status: 'done', asked: true });
    expect(await found(ps, 'Starbucks')).toEqual([id]);
  });

  it('lets a read already started finish when switched off, and skips one still waiting', async () => {
    let switchedOff = false;
    const switchOffOnceListed = (steps: PluginJobCode): PluginJobCode => ({
      ...steps,
      async items(input, ctx) {
        const items = (await steps.items?.(input, ctx)) ?? [];
        if (!switchedOff) await ps.plugin.saveSettings(autoOcrOff);
        switchedOff = true;
        return items;
      },
    });
    await using ps = await startOcr({ readText: switchOffOnceListed });
    const first = await upload(ps, await receiptPicture('png'), 'receipt.png', 'image/png');
    const second = await upload(ps, await receiptPicture('jpg'), 'receipt.jpg', 'image/jpeg');

    await ps.settle();

    expect(await statusOf(ps, first)).toMatchObject({ status: 'done', asked: false });
    expect(await statusOf(ps, second)).toMatchObject({
      status: 'skipped',
      reason: 'auto_ocr_off',
    });
    expect(await found(ps, 'Starbucks')).toEqual([first]);
    expect(await pluginTextsOf(ps, second)).toEqual([]);
  });

  it('reads an automatic read still waiting when someone pressed Run OCR on it meanwhile', async () => {
    let second = '';
    let pressed = false;
    const pressOnceListed = (steps: PluginJobCode): PluginJobCode => ({
      ...steps,
      async items(input, ctx) {
        const items = (await steps.items?.(input, ctx)) ?? [];
        if (!pressed) {
          pressed = true;
          await ps.plugin.saveSettings(autoOcrOff);
          expect(await runOcr(ps, second)).toMatchObject({ status: 'waiting', asked: true });
        }
        return items;
      },
    });
    await using ps = await startOcr({ readText: pressOnceListed });
    await upload(ps, await receiptPicture('png'), 'receipt.png', 'image/png');
    second = await upload(ps, await receiptPicture('jpg'), 'receipt.jpg', 'image/jpeg');

    await ps.settle();

    expect(await statusOf(ps, second)).toMatchObject({ status: 'done', asked: true });
    expect(ps.jobRuns()).toHaveLength(2);
  });

  it('reads nothing already skipped when it is turned back on', async () => {
    await using ps = await startOcr({ settings: autoOcrOff });
    const id = await upload(ps, await receiptPicture('png'), 'receipt.png', 'image/png');
    await ps.settle();

    await ps.plugin.saveSettings({ languages: ['eng'], autoOcr: true });
    await ps.settle();

    expect(await statusOf(ps, id)).toMatchObject({ status: 'skipped', reason: 'auto_ocr_off' });
    expect(ps.jobRuns()).toEqual([]);
    expect(await found(ps, 'Starbucks')).toEqual([]);
  });
});
