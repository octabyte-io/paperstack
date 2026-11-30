# Troubleshooting

Find what you see in the list below. Each line links to the fix on its topic's page.

## Starting up

- **The api or the worker stops at start with a settings error.** A setting in `.env` is wrong or
  missing; the log lists every problem at once. See [Check that it runs](install.md#check-that-it-runs).
- **The api stops at start because of the secrets key.** See [The secrets key](security.md#the-secrets-key).
- **The api stops at start because of its files folder or the S3 bucket.** See
  [Keep files in a folder of your own](storage.md#keep-files-in-a-folder-of-your-own) and the
  table of log lines under [Storing files in S3-compatible storage](storage.md#storing-files-in-s3-compatible-storage).
- **The setup page refuses the setup code.** Use the last `Setup code` line in the log; see
  [Setup and the setup code](install.md#setup-and-the-setup-code).

## Signing in

- **Sign-in says "Too many tries".** See [The sign-in brake](security.md#the-sign-in-brake-too-many-tries).
- **Someone forgot their password and email isn't set up.** See
  [Locked out? Get a reset link from the server](email.md#locked-out-get-a-reset-link-from-the-server).
- **Every visitor shows the same IP address, or the cookie isn't secure behind HTTPS.** See
  [Which proxies are trusted](https-and-proxy.md#which-proxies-are-trusted-trusted_proxies) and
  [Check your cookie is secure](https-and-proxy.md#check-your-cookie-is-secure).

## Using PaperStack

- **People see "Too many requests".** See [Flood limits](security.md#flood-limits).
- **An upload is refused as too big, or as a type that isn't allowed.** See
  [Upload size limit](storage.md#upload-size-limit) and [Allowed file types](storage.md#allowed-file-types).
- **A document fails to download with "This document's file could not be found on the server."**
  The files weren't copied when storage was switched; see [Switching storage](storage.md#switching-storage).
- **The test email fails.** See [The test email fails](email.md#the-test-email-fails).

## Plugins

- **A plugin is listed as "Can't be read" or "Doesn't fit this PaperStack".** See
  [A plugin that can't be read](plugins.md#a-plugin-that-cant-be-read).
- **A plugin makes a page hang.** Turn it off; see
  [Trusting plugins](plugins.md#trusting-plugins-official-and-sandboxed).
- **OCR says a language "isn't installed on this server".** See [OCR languages](plugins.md#ocr-languages).
- **Admins see a plugin secret as "Can't be read, enter it again".** The secrets key doesn't fit it;
  see [The secrets key](security.md#the-secrets-key).

## Backups

- **`paperstack backup` or `restore` stops with an `error:` line.** Each code is explained under
  [When something goes wrong](backups.md#when-something-goes-wrong).
- **A backup or restore ends with exit code 3.** Some files were missing or damaged; see
  [Make a backup](backups.md#make-a-backup).

## Problems with no page of their own

### The app shows "Reference: …" after something went wrong

The reference is the start of the request id. Search the logs for it to see what happened:

```sh
docker compose logs web api worker | grep 1b9d6bcd
```

More on reading the logs is in [Logs](monitoring.md#logs).

### Something is wrong and you don't know where to look

Start with the status page and the logs:

1. Open `/status`: it shows whether Web, API, Database, Storage and the Queue server are up.
2. Read what the api and the worker wrote last:

   ```sh
   docker compose logs --tail 100 api worker
   ```

3. Check that every container runs and is healthy:

   ```sh
   docker compose ps
   ```

A container that keeps restarting says why at the end of its log.
