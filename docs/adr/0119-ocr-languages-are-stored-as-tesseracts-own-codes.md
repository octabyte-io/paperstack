# OCR languages are stored as Tesseract's own codes

The OCR plugin's Languages setting (a `choices` setting, ADR 0113) stores each language as Tesseract's own code: `eng`, `deu`, `chi_sim`, `pol`. These are the same names as the language files (`pol.traineddata`). The OCR provider interface inside the plugin takes these codes too (`languages: ["eng", "deu"]`), not short world codes such as `en`. A provider that names languages differently, such as a cloud reader after v1.0, turns these codes into its own names.

The options list every Tesseract language by its plain name, sorted A to Z ("German", "German (Fraktur)", "Polish"). It leaves out the `script/...` groups (ADR 0117) and the two files that aren't languages, `osd` (finds page rotation) and `equ` (maths symbols). The ticked codes go to Tesseract in that option order (English and German read as `eng+deu`). At most 3 can be ticked, because each extra language slows every page against its fixed 25-second limit.

Saved values are hard to rename. Under ADR 0113, a saved item that is no longer an option is dropped, so renaming a code later would quietly untick people's languages.

## Considered options

- **Short world codes (`en`, `de`)**: they read better to a cloud provider, but many Tesseract languages have no two-letter code (Simplified Chinese, Fraktur German, Middle English). We would have to make up names for those and keep a lookup table to the file names. Tesseract is the only reader until after v1.0, so the table would serve no one yet.
- **Full language tags (`zh-Hans`, `de-Latf`)**: they cover more cases, but many still have to be made up, and the setting's value would no longer match the file an admin drops into `ocr-languages/`.
