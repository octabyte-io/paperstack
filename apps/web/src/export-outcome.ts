import type { Export, ExportPreview } from './export-view';
import { folderNotAvailableText, Problem, troubleText } from './form-problem';

/** What came of a call about an export: what the api answered, or why it refused, in words. */
type Outcome<Answered> = Answered | { kind: 'refused'; message: string };

/** What the dialog says when a selection holds more ids than one request can carry. */
export const tooManySelectedText =
  'Too many documents are selected to export at once. Select fewer, or export their folder instead.';

/** The refusal of a call that wasn't answered as hoped, in words to show in the dialog. */
function refusalOf(status: number, body: unknown): { kind: 'refused'; message: string } {
  const problem = Problem.safeParse(body);
  if (status === 404 && problem.success && problem.data.code === 'folder_not_found')
    return { kind: 'refused', message: folderNotAvailableText };
  if (status === 413 && problem.success && problem.data.code === 'request_too_large')
    return { kind: 'refused', message: tooManySelectedText };
  // A start refused for the person's other exports, or because nothing goes in: the dialog's words.
  if (status === 409 && problem.success) return { kind: 'refused', message: problem.data.detail };
  return { kind: 'refused', message: troubleText(body) };
}

/** What came of starting an export: the export to follow, or why it didn't start. */
export function startOutcome(
  status: number,
  body: unknown,
): Outcome<{ kind: 'started'; exported: Export }> {
  return status === 202 ? { kind: 'started', exported: body as Export } : refusalOf(status, body);
}

/** What came of asking what an export would hold: the preview, or why there is none. */
export function previewOutcome(
  status: number,
  body: unknown,
): Outcome<{ kind: 'previewed'; preview: ExportPreview }> {
  return status === 200
    ? { kind: 'previewed', preview: body as ExportPreview }
    : refusalOf(status, body);
}
