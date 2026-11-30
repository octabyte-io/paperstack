// Auto-tag by file type across the api restart in `pnpm smoke` (scripts/smoke.ts), in order: the
// older Auto-tag keeps a record (scripts/smoke-plugin-data.ts), its settings are saved
// (scripts/smoke-plugin-settings.ts) once its tab, fact line, list action, row-menu item and
// settings section have been checked (scripts/smoke-plugin-points.ts), "Tag existing documents" runs (scripts/smoke-plugin-jobs.ts)
// and its plugin UI is listed and served (scripts/smoke-plugin-ui.ts); after the restart, with the
// real folder in place, its plugin UI, its runs, its upgraded data and its settings are checked
// again, the list action's run is still read by the person who started it, and its plugin UI and
// points are gone once it is off. "File PDFs into a folder", which needs Auto-tag
// >=1.0.0, is refused before the restart and files a fresh PDF after it (scripts/smoke-pdf-folder.ts).
// First of all, before Auto-tag is on, and last after the restart, the community Word count's
// sandboxed frame is checked across the restart (scripts/smoke-plugin-frames.ts). Last before the
// restart, OCR (built into the api image) is turned on and reads a receipt, whose "OCR" section the
// owner, a Member and the Viewer use, then a scanned PDF, a fax TIFF and the PDF's version 2; first
// after it, all are still found as before and OCR is turned off (scripts/smoke-ocr.ts). Then, still
// before the restart, AI (built in too) suggests a title and a description for a text invoice and a
// scanned one from the fake AI server, fills in a scanned invoice's title, tags and fields once set
// to with the command line, runs "Suggest with AI" on three documents and is uninstalled again
// (scripts/smoke-ai.ts, scripts/smoke-ai-fill.ts).
import { autoTagIsUpgraded, olderAutoTagIsTurnedOn } from './smoke-plugin-data.ts';
import {
  autoTagAndItsRunsOutliveRestart,
  existingDocumentsAreTagged,
} from './smoke-plugin-jobs.ts';
import { pluginSettingsAreSaved, pluginSettingsOutliveRestart } from './smoke-plugin-settings.ts';
import {
  pluginUIAfterRestart,
  pluginUIBeforeRestart,
  pluginUILeavesOutAutoTagOff,
} from './smoke-plugin-ui.ts';
import { pdfFolderFilesPdfs, pdfFolderNeedsNewerAutoTag } from './smoke-pdf-folder.ts';
import {
  type PointsBeforeRestart,
  pluginPointsAfterRestart,
  pluginPointsBeforeRestart,
  pluginPointsLeftOutAutoTagOff,
} from './smoke-plugin-points.ts';
import { type OcrRead, ocrOutlivesRestart, ocrReads } from './smoke-ocr.ts';
import { aiSuggests } from './smoke-ai.ts';
import { aiFillsIn } from './smoke-ai-fill.ts';
import {
  type FramePageServed,
  pluginFramesAfterRestart,
  pluginFramesBeforeRestart,
} from './smoke-plugin-frames.ts';

/** What the steps before the restart leave for the steps after it to check. */
interface BeforeRestart {
  pdf: string;
  tagRun: Awaited<ReturnType<typeof existingDocumentsAreTagged>>;
  /** The address its UI file is served at. */
  uiFile: string;
  /** Word count's frame page. */
  frame: FramePageServed;
  /** The run of Auto-tag's list action. */
  points: PointsBeforeRestart;
  /** The receipt and the scans OCR read. */
  ocr: OcrRead;
}

/** Before the restart, as the owner (`cookie`) and the Viewer (`viewerCookie`), with an access token. */
export async function autoTagBeforeRestart(
  cookie: string,
  viewerCookie: string,
  token: string,
): Promise<BeforeRestart> {
  // Its documents are deleted for good before Auto-tag is on, so Auto-tag never meets them.
  const frame = await pluginFramesBeforeRestart(cookie, viewerCookie);
  const pdf = await olderAutoTagIsTurnedOn(cookie);
  const points = await pluginPointsBeforeRestart(cookie, pdf, token);
  await pluginSettingsAreSaved(cookie);
  await pdfFolderNeedsNewerAutoTag(cookie);
  const tagRun = await existingDocumentsAreTagged(cookie);
  const uiFile = await pluginUIBeforeRestart(cookie);
  const ocr = await ocrReads(cookie, viewerCookie);
  // AI is uninstalled again at the end, so it has nothing to carry over the restart.
  await aiSuggests(cookie, viewerCookie);
  await aiFillsIn(cookie);
  return { pdf, tagRun, uiFile, frame, points, ocr };
}

/** After the restart, as the owner (`cookie`), before the other uploads. */
export async function autoTagAfterRestart(cookie: string, before: BeforeRestart): Promise<void> {
  // OCR off first, so it reads none of the uploads below.
  await ocrOutlivesRestart(cookie, before.ocr);
  // First, while Auto-tag is on: the checks after these end with Auto-tag turned off.
  await pluginUIAfterRestart(cookie, before.uiFile);
  await pluginPointsAfterRestart(cookie, before.points);
  await pdfFolderFilesPdfs(cookie);
  const png = await autoTagAndItsRunsOutliveRestart(cookie, before.tagRun);
  await pluginUILeavesOutAutoTagOff(cookie);
  await pluginPointsLeftOutAutoTagOff(cookie, before.pdf);
  await autoTagIsUpgraded(cookie, before.pdf, png);
  await pluginSettingsOutliveRestart(cookie);
  await pluginFramesAfterRestart(cookie, before.frame);
}
