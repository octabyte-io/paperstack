# Turning a plugin off stops its job runs for good, and a new version carries them on

What the plugin lifecycle (ADR 0077) does to job runs (ADR 0075):

- **Disable**: in the same transaction that turns the switch off, every waiting or running run becomes stopped. The item in progress is cut off at once and its result is ignored even if it lands later; waiting retries are dropped. Then `onDisable` runs as usual.
- **Enable again**: stopped runs stay stopped and are never resumed. To do the work again the admin clicks the plugin command again, or the plugin starts the job from `onEnable`.
- **New version** (up or down, taken in at api start): waiting and running runs carry on under the new code, skipping items already done, as after any restart. Runs of a job the new version no longer lists become stopped.
- **Held off** (folder missing, can't be read, doesn't fit): runs are left untouched, nothing runs, and they carry on once the plugin is back. Turning it off meanwhile stops them as above.
- **Uninstall** (only while off, so nothing is live): all the plugin's runs and failed items are deleted with its row; a reinstall starts with an empty job list. The audit log keeps the lasting record.

A stopped run saves a fixed reason, "Plugin turned off" or "Job not in this version", shown beside it on the plugin's page.

We chose stopping over pausing because the plugin token dies at the click, so a finishing item could only fail, and because events are dropped while a plugin is off (ADR 0067): a week-old run waking up on re-enable would surprise the admin. We chose carrying runs over a version change because an update is just a restart (ADR 0077) and a restart already resumes runs, while a held-off plugin must come back exactly as it was.

## Considered Options

- **Let the current item finish before stopping**: its API calls fail anyway once the token is gone, and "off" would no longer mean off at once.
- **Pause on disable, resume on enable**: against dropping events while off, and surprising after a long pause.
- **Stop runs on every version change**: throws away finished work for nothing a restart doesn't already handle.
- **Keep runs after uninstall until the 30-day clean-up**: the page that shows them is gone, and uninstall already wipes everything but the plugin's own data.
