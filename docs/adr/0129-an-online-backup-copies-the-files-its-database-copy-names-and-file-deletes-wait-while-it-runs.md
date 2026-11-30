# An online backup copies the files its database copy names, and file deletes wait while it runs

`paperstack backup` runs while people keep working, so the stored files and the database must still agree in the backup. It first takes the database copy, then copies exactly the files that copy names (every version's file and thumbnail, every logo), read by key from the same frozen moment, never by listing storage: later uploads, half-written files in `.tmp` and stray files are left out, and the same rule works unchanged for local storage and S3 because a key is written once and never overwritten. New files are always stored before their rows, so the only way a named file can vanish mid-backup is a delete; deleting for good (and replacing or removing a logo) therefore removes the rows at once but only puts the files' keys on a "files waiting to be deleted" list in the database, in the same transaction, and a background clean-up deletes them only while no backup holds its database lock (a lock that ends by itself if the backup dies). People never wait, the backup is always whole, and a file that fails to delete is retried rather than left "to delete by hand".

The backup copies thumbnails rather than letting the worker remake them (catch-up only remakes current versions' thumbnails, and a big restore would keep the worker busy for hours). It checks each version file's SHA-256 against its row while copying. A missing or mismatched file, which can then only be damage from before the backup, does not stop the backup: it is named (document title and version) on screen and in the backup, and the command ends with a warning and a distinct exit code so a cron job notices.

## Considered Options

- **Emptying the trash waits, or is refused, while a backup runs**: a stuck screen for minutes on a big install.
- **Let the delete happen and note the missing file**: every restore would then have to repair documents left without a file.
- **Stop the backup on a missing file**: one lost file would make the install impossible to back up at all.
