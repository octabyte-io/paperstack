# Monitoring

This page covers watching a running PaperStack server: its [logs](#logs), the [metrics](#metrics)
it can serve to your own Prometheus, and the [error reports](#error-reports) it can send to your own
tracker. Settings → System shows the same background work in the app.

## Logs

### How much is logged: `LOG_LEVEL`

How much web, the api and the worker write to their logs (`docker compose logs web api worker`):

| Value            | What is logged                                                                          |
| ---------------- | --------------------------------------------------------------------------------------- |
| `error`          | Only things that went wrong.                                                            |
| `warn`           | Also things that may need a look, such as a wrong setup code or a try that runs again.  |
| `info` (default) | Also what happens: one line for each request, job and event delivery when it ends.      |
| `debug`          | Every detail, including the health checks Docker and your proxy make every few seconds. |

Anything else, such as `INFO` or `verbose`, stops web, the api and the worker at start. Empty means `info`.

Each entry is one line of JSON, so log tools can read it. Every line has the same field names: `level`,
`timestamp`, `pid`, `context`, `message`, `app` (`web`, `api` or `worker`) and, where they apply, `requestId`,
`userId`, `tokenId`, `method`, `path`, `status`, `durationMs`, `queue`, `jobId`, `versionId`, `eventId`, `handler`,
`plugin`, `runId`, `item` and `attempt`.

Web writes one line for each page it serves, with `method`, `path` (without the part after `?`),
`status` and `durationMs`. Requests under `/api`, Next.js's own files (`/_next/…`) and images get no web
line: the api writes the line for `/api`, and the rest would only repeat the page's.

Whatever else web prints, Next.js's own messages included, is a JSON line too, with the context
`Console`; errors and warnings there keep only their first line, cleaned as error reports are (see
below). A start refused for invalid settings is one `error` line listing every problem. Only what is
written before web's start-up hook runs, or straight to the output rather than through `console`
(such as Node's own message when the process dies), stays plain text.

A request's line names the person by user id, an access token by its id (`tokenId`), or a plugin by
name, and its path without the part after
`?`. Logs never hold the full address or what was sent.

Logs name people, documents and files by id only, so you can share them when asking for help. They
never hold passwords, tokens, cookies, secrets, document text, search words, file names, document
titles, email addresses or IP addresses. A line about an email names the user it belongs to, such as
`Email reset to user <id>: sent`, or "an unknown address" when no user has it. The one exception is the
setup code, which the api logs until setup is done so you can read it from the log. Because no line
holds an IP address, tools that block addresses by reading logs (such as fail2ban) can't use them;
PaperStack's own [flood limits and sign-in brake](security.md#flood-limits) already slow down
repeated tries, and the [audit log](security.md#keeping-the-audit-log) keeps the address of each
recorded action.

The worker writes one line when each job (a thumbnail, reading a file's text), each handler's delivery
of an event and each plugin job item ends, with its ids (`queue`, `jobId` and `versionId`, `eventId` and
`handler`, or `plugin`, `runId` and `item`), `durationMs` and `attempt`: at `info` when it is done,
`warn` when it failed and will be tried again, and `error` when it gave up. Its start is logged at
`debug` only.

A plugin's own lines (what it logs and prints) are written by the worker too, tagged `plugin` with the
ids of the work they were written in, each of the plugin's secrets shown as `[secret]`, and cut at
about 8 KB.

### Finding a request with its id

Web gives every request a fresh request id, always replacing one the visitor sent, and hands it to the
api with the `/api` request and with each call web makes to the api for a page. The id is written on
every line that request logs: web's page line, the api's lines, and the worker's lines for the jobs, event
deliveries, plugin job runs and plugin calls the request started, and the plugin's own lines and api
calls made for them. The api sends it back in the `X-Request-Id` header. When something goes wrong
unexpectedly, the app shows the start of that id as a reference, such as "Reference: 1b9d6bcd". To find
what happened, search the logs for it:

```sh
docker compose logs web api worker | grep 1b9d6bcd
```

## Metrics

PaperStack can serve [Prometheus](https://prometheus.io/) metrics from the api and the worker. They are
off until you set `METRICS_PORT` in `.env`, for example `METRICS_PORT=9464`. The api and the worker then
each serve `/metrics` on that port inside their own container, and each writes one line when it starts:
"Metrics on: port 9464", saying whether a token is required.

`compose.yaml` never publishes the port, and web never serves metrics: only something on PaperStack's
Docker network can read them, at `http://api:9464/metrics` and `http://worker:9464/metrics`. Run
Prometheus on that network, for example as a service of its own added to `compose.yaml`.

On a Docker host other people's containers share, also set `METRICS_TOKEN`. A scraper must then send it as
`Authorization: Bearer <token>`, or it gets `401`. In Prometheus that is the scrape job's
`authorization: { credentials: <token> }`. Access tokens never open metrics: they belong to one
organization's documents, not to the whole install.

Both apps report Node's own memory, CPU and event loop numbers, and `paperstack_build_info{app, version}`.
The api adds its requests:

| Metric                                                   | What it counts                                                      |
| -------------------------------------------------------- | ------------------------------------------------------------------- |
| `paperstack_http_requests_total{method,route,status}`    | Requests the api answered.                                          |
| `paperstack_http_request_duration_seconds{method,route}` | How long the api took to answer, in ten buckets from 10 ms to 10 s. |

`route` is the address pattern, such as `/api/v1/documents/:id`, or `unmatched` when no address matched.
Health checks and the metrics address are not counted, and a scrape is logged at `debug` only.

The api also reports the background work, read afresh on each scrape. These are the same numbers
Settings → System shows, for the whole install. Only the api reports them, so several workers never
count them twice, and they keep coming while the worker is down:

| Metric                                           | What it reports                                                                                                                                |
| ------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| `paperstack_queue_items{queue,state}`            | Items `waiting`, `running` and `failed` (still kept) in `thumbnails`, `file-texts` and `event-deliveries`. Event deliveries have no `running`. |
| `paperstack_queue_oldest_waiting_seconds{queue}` | How long the oldest item still waiting in each queue has waited, in seconds; 0 while none waits.                                               |
| `paperstack_plugin_job_runs{plugin,state}`       | Each installed plugin's job runs `waiting`, `running` and `failed` (finished with failures, still kept).                                       |
| `paperstack_queue_server_up`                     | 1 while the queue server (Valkey) answers, else 0.                                                                                             |

While the queue server is down, `paperstack_queue_server_up` is 0 and the `thumbnails` and `file-texts`
series are left out; event deliveries and plugin job runs still report. To be told when work piles up,
alert on, for example, `paperstack_queue_oldest_waiting_seconds > 3600` or
`paperstack_queue_items{state="failed"} > 0`. Settings → System says "Metrics: On, port 9464" once
metrics are on.

Each worker reports the work it did itself, counted as each try ends and its ending line is logged. With
several workers, add their numbers up, for example `sum by (queue, outcome) (rate(paperstack_work_finished_total[5m]))`:

| Metric                                                       | What it counts                                                                                                                                                                     |
| ------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `paperstack_work_finished_total{queue,outcome}`              | Tries of jobs in `thumbnails` and `file-texts` and of handler deliveries in `event-deliveries` that ended: `done`, `retrying` (failed, runs again) or `gave_up` (failed for good). |
| `paperstack_work_duration_seconds{queue}`                    | How long each of those tries took, in buckets from 0.1 s to 5 minutes.                                                                                                             |
| `paperstack_plugin_job_items_finished_total{plugin,outcome}` | Tries of each plugin's job items that ended, with the same outcomes. A job's listing step is not counted.                                                                          |
| `paperstack_plugin_job_item_duration_seconds{plugin}`        | How long each of those tries took, in the same buckets.                                                                                                                            |

A delivery dropped because its plugin was turned off meanwhile counts as `done`. A try cut off by the
worker's shutdown is not counted: it runs again. Alert on, for example,
`increase(paperstack_work_finished_total{outcome="gave_up"}[1h]) > 0`.

Metrics never hold an id, a real path, a file name, a title, a tag, an email address, an IP address or an
error message: their only labels are `app`, `version`, `method`, `route`, `status`, `queue`, `state`,
`outcome` and `plugin`.

## Error reports

PaperStack can send its unexpected errors to your own error tracker: [Sentry](https://sentry.io/),
[GlitchTip](https://glitchtip.com/) or [Bugsink](https://www.bugsink.com/), on your server or theirs.
Reports are off until you set `SENTRY_DSN` in `.env` to the DSN of a project there, for example
`SENTRY_DSN=https://<key>@bugs.example.com/1`. Until then nothing leaves the server. The one setting
serves the web server, the api and the worker. With it set, each writes one line when it starts:
"Error reports on: sending to bugs.example.com" (without it, "Error reports off: SENTRY_DSN is not
set"). Settings → System shows it too: "Error reports: On, sent to bugs.example.com", or "Off".

What is reported, each with the request id that the person saw as their reference and that the log
lines carry, so a report leads you to the full story in the logs:

- by the api: a server error (`500`) and a crash nobody caught (the api then stops, as before, and
  Docker starts it again);
- by the web server: an error a page, a form or the forwarding to the api threw on the server;
- by the worker: a crash nobody caught (it then stops as the api does); a thumbnail, file text or
  event delivery that failed on its last try, with its queue and job id; and a plugin's job run whose
  first item fails on its last try (one report per run, however many items fail), its event handler
  failing on its last try, or a failed plugin hook, tagged `plugin` and `plugin_version`, so you can
  filter plugin errors apart from PaperStack's own.

Nothing is reported for a `4xx` answer, a try that will run again, or a failure already explained, such
as a full disk, a mail server that didn't answer, a file that can't be read, or a plugin giving up on
purpose (`GiveUp`, `ItemFailed`). The browser never reports.

Plugins start with an empty environment and never see `SENTRY_DSN`, and a plugin's `ctx.log` lines are
never sent. A plugin's report never holds the plugin's own reason, which is its free text: only the
type `PluginFailed`, a fixed description ("A plugin job item failed", "A plugin handler failed", "A
plugin hook failed") and the plugin tags. The reason stays in the worker's log.

PaperStack builds each report itself, without Sentry's own code, from a fixed list of fields only:

- the app (`web`, `api` or `worker`), the PaperStack version and the environment;
- the error's type and its message, with anything that looks like an email address, an IP address, a
  file path, a file name (anything shaped `name.ext`), a link or a quoted value replaced by `[removed]`,
  and only its first line;
- its stack frames, as file, function and line;
- the request id, and the route pattern (such as `/api/v1/documents/:id`) with the method and status;
- for background work, the queue name and the job id, and the plugin's name and version for a plugin's.

A report never holds document text, file names, titles, email addresses, IP addresses, headers,
cookies, bodies, query strings, job data, local variables, user ids or the server's hostname.

The DSN holds the project's key: keep it like a password. Backups leave it out, so set it again after a
restore.
