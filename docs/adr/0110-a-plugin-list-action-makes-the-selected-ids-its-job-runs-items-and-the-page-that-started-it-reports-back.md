# A plugin list action makes the selected ids its job run's items, and the page that started it reports back

A plugin's list action (`listActions` in the manifest, ADR 0107) starts its named job in the background with the selected documents and never waits for an answer while the person watches. PaperStack saves the selected ids straight in as the run's job items, skips the job's listing step and passes an empty input (`{}`), so the plugin's `run(item, input)` gets one document id at a time. A selection may hold at most 1,000 documents for a plugin list action: past that the button is greyed out with "Select at most 1,000 documents". Who may start it, and on which documents, is in "Plugin items follow the person's rights, and never show on documents the plugin can't see" (ADR 0111).

We chose items over input because a job's input is capped at 64 KB (ADR 0075), which holds only about 1,600 ids, and because one job can then serve both a plugin command that lists every document ("Re-tag all") and a list action on the selection ("Re-tag these") with no extra code. We capped the selection at 1,000 because a selection holds only rows loaded on screen, so a bigger one is not normal use, and the start request stays small; a run's 100,000-item cap (ADR 0080) is far above it.

## Starting

- Every click starts a new run. Unlike a plugin command there is no key, so two selections can run side by side; the button only shows it is busy while the start request is out.
- A plugin that is off or held off, has a required setting empty, or already has 1,000 runs waiting or running starts nothing, and the person gets an error toast: "Auto-tag is off right now.", "Auto-tag needs its settings filled in first. Ask an admin." or "Auto-tag is busy. Try again in a while."
- A start writes one audit entry, `plugin.list_action_run`, with the person as doer, naming the action and how many documents ("Sam ran Re-tag of Auto-tag by file type on 20 documents"), and sends no event, like `plugin.command_run` and `plugin.call_run`. The changes the job then makes are the plugin's own, with the plugin as doer (ADR 0076).

## Reporting back

- At start the toast says "Started Re-tag on 20 documents" and the selection is cleared.
- While the page stays open it reads the run again every few seconds. When the run ends a second toast says "Re-tag done on 20 documents", "Re-tag failed on 3 of 20 documents" with "Select the 3", or "Re-tag failed", and the rows still on screen are read again so the changes show.
- A person leaving the page gets no report; the run still shows on the plugin's page in Settings → Plugins. There is no live push and no notification centre.
- Reading runs needs `plugins.manage`, so a new small route lets a person read only the runs they started themselves: state, counts and failed document ids. The toast's "See run" link to the plugin's page shows only to Owner and Admins.

## Row menu

A row-menu item stays a plugin call (ADR 0107), run at once on its one document. A list action on a selection of one is simply a run of one item.

## Considered Options

- **The ids in the job's input, handed back by its listing step**: hits the 64 KB input cap at about 1,600 ids, and every plugin author writes the same listing step.
- **No cap below the run's 100,000 items**: a selection can't reach that from loaded rows, and a huge start request buys nothing.
- **One command-like key per action**: would stop a second selection while the first runs.
- **Live push or a notification centre for the end of a run**: the app has neither, and polling while the page is open covers the normal case.
- **One audit entry per selected document for the click**: floods the log next to the plugin's own entries; the count and the plugin's entries say the same.
