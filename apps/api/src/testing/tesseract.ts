import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

/**
 * Fails, telling the developer what to install, unless `tesseract` with its English data and
 * libvips' `vipsthumbnail` can be run with this `PATH`. Tests of the built OCR plugin call it
 * first, so a computer without them fails those tests clearly instead of skipping them.
 */
export async function expectTesseract(path = process.env.PATH): Promise<void> {
  try {
    const run = (program: string, args: string[]) =>
      promisify(execFile)(program, args, { env: { PATH: path } });
    await run('vipsthumbnail', ['--vips-version']);
    const { stdout } = await run('tesseract', ['--list-langs']);
    if (!stdout.split('\n').includes('eng')) throw new Error('No English data');
  } catch {
    throw new Error(
      'OCR needs tesseract, its English data and libvips’ vipsthumbnail: install them (apk add tesseract-ocr tesseract-ocr-data-eng vips-tools, apt install tesseract-ocr tesseract-ocr-eng libvips-tools, or brew install tesseract vips).',
    );
  }
}
