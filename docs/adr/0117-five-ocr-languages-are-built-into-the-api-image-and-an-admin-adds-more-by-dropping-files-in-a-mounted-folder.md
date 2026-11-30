# Five OCR languages are built into the api image, and an admin adds more by dropping files in a mounted folder

The OCR plugin reads with the system `tesseract` program in the api image, which the worker also runs. That image ships five languages ready to use: English, German, French, Spanish and Italian. They come from Alpine's `tesseract-ocr-data-eng`, `-deu`, `-fra`, `-spa` and `-ita` packages, which hold Tesseract's normal file set (4.1.0, not "fast" or "best"). English alone is 22.4 MB, and the other four add about 61 MB.

- **Adding a language**: the admin copies a `.traineddata` file (any file set they like) into the `ocr-languages` folder next to `compose.yaml`. The shipped `compose.yaml` mounts that folder read-only on the worker as `extra/`, a subfolder of Tesseract's own language folder. The plugin then reads it as `-l extra/pol`. This works offline and needs no root and no new image. A restart of the worker is enough.
- **What can be ticked**: the Language setting (`choices`, ADR 0113) lists every Tesseract language by its plain name, not the `script/...` groups. That way a language added to the folder can be ticked without a new plugin version.
- **A ticked language with no file**: Tesseract on its own quietly skips a missing language when another one loads, so the plugin checks the files before every read. A document whose ticked languages aren't all installed fails at once, with no retries, and a fixed reason ("Polish isn't installed on this server"). Running OCR again after adding the file reads it. Saving the setting is never refused, because the settings system checks only against the manifest.

## Considered options

- **English only built in**: the smallest image, but most early users would have to add a file before their first useful read.
- **Tesseract's fast files downloaded at build time**: about a fifth of the size, but a bit less accurate, and it means checking and updating our own download instead of Alpine's packages.
- **A setting that installs packages at every start (as Paperless does)**: needs internet and root, and the container runs as a normal user.
- **A second "all languages" image tag**: hundreds of MB and a second image to build for every release.
- **Admins build their own image**: works, but every upgrade means rebuilding it.
- **Reading with the installed languages only when one is missing**: the read looks fine while the missing language's words come out wrong, and nobody notices.

The `ocr-languages` folder is now also mounted, writable, in the api, so backups hold it and restore can put it back; the worker still reads it read-only: see "A backup is one plain tar with the manifest first, and PaperStack leaves encryption to the person".
