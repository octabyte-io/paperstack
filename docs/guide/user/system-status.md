# System status and background jobs

## The status page

Anyone can open `/status`, signed in or not, even while the database is down. It shows whether each
part of PaperStack answers: Web, API (with its version), Database, Storage and the Queue server, each
Up, Down or Unknown, and a summary of what is wrong and what to check. Reload the page, or press
**Check again**, to check again.

If you are signed in as a Member or Viewer, the page also tells you whom to ask: the Owner or an Admin
of your organization.

## Settings → System

The Owner and Admins get **System**, the last item in Settings. Opening `/status` takes them there
too. The page shows how the install is doing at the moment it loaded; it never refreshes by itself.

- **Things that need you:** a red box at the top, only when something is wrong, with one line per
  problem: a part of PaperStack that isn't answering, failed items in a queue, or a plugin's job runs
  that ended with failures (with **Open its Jobs**).
- **Status:** the same rows as the status page.
- **Error reports:** "Metrics: Off", or "Metrics: On, port 9464" once your server admin has turned
  metrics on (see the server guide's Monitoring page).
- **Background work:** one table with what is **Waiting**, **Running** and **Failed** in each of
  PaperStack's own queues:
  - **Thumbnails** makes the small pictures of each page;
  - **Reading file text** reads the words in each file so search can find them;
  - **Event deliveries** tells plugins and PaperStack's own handlers what happened to documents.

  Waiting counts new work, catch-up work and work resting before another try. Failed counts work
  that used all 5 tries or gave up for good. Under **Plugin jobs**, each installed plugin with jobs
  shows its job runs waiting, running and ended with failures, and an **Off** or **Held off** tag
  when it isn't running. Its name opens the **Commands & jobs** tab of its page in Settings →
  Plugins, where its runs are retried.

While the queue server is down, the Thumbnails and Reading file text rows say "Can't reach the queue
server". Event deliveries and plugin rows still show.

## Failed thumbnails and file text, and Retry

Open the **Thumbnails** or **Reading file text** row (or press **See and retry** in the red box) to
see its failed items in a panel on the right, newest first. Each shows its document, the version, how
many tries it made, when it failed and the error of its last try. **Gave up for good** marks a file
PaperStack couldn't draw or read at all, such as a broken file or a page too large.

- **Retry** gives one item 5 fresh tries, and clears "gave up for good" first, so fix the cause
  before you retry (for example free up storage, or add a missing OCR language).
- **Retry all failed** does the same for every failed item of that queue, after asking. It says how
  many it retried, and how many it skipped because someone else retried them meanwhile.

Failed items are kept 30 days (at most 10,000 per queue), then cleaned up. While one is kept,
PaperStack doesn't try that version again by itself; once it is cleaned up, the next catch-up tries
it again. Every Retry is written in the audit log. While the queue server is down, Retry is off.

## Failed event deliveries, and Retry

Open the **Event deliveries** row (or press **See and retry** in the red box) to see every handler's
failed deliveries, PaperStack's own and each plugin's, newest first. Each shows the document the
event was about, which handler and event it is for (such as "For Auto-tag · document.updated"),
how many tries it made, when it failed and the error of
its last try. **Gave up for good** marks a delivery the plugin gave up on at once.

- **Retry** puts one delivery back to waiting with 5 fresh tries. A retried delivery goes ahead of
  newer events of the same document still waiting for that handler, but after those already
  delivered, so it may arrive after newer events.
- A delivery for a plugin that is off or held off can't be retried: Retry says so ("Can't retry:
  Auto-tag is off") and the delivery stays. Turn the plugin on first.
- **Retry all failed** retries every failed delivery, skipping those of plugins that aren't on, and
  says how many it retried and skipped.

A failed delivery is kept with its event, 30 days after the event finished; a retried event is kept
30 days from when it finishes again. Every Retry is written in the audit log; it sends no event.
