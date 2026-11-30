/**
 * The format of the whole archive (ADR 0131): its layout and its metadata files. `export.json`
 * and `READ ME.txt` say it; it covers `documents.csv` and `left out.csv` too, which keep one row
 * per document and so carry none of their own. Raised only for a change of layout that breaks tools.
 */
export const formatVersion = 1;
