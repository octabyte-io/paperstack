# Error reports are built from a fixed list of allowed fields and sent only when `SENTRY_DSN` is set

PaperStack ships its own small error reporter, not Sentry's SDK. It speaks Sentry's event format, so Sentry, GlitchTip and Bugsink all accept it. It sends errors only: no traces, sessions or breadcrumbs. It stays off until `SENTRY_DSN` is set, and that one setting serves the web server, the api and the worker. Each report is built from a fixed list of allowed fields, so nothing leaves the server unless we put it in on purpose. A filter that tries to remove the bad parts from everything an SDK collects can miss things. The browser does not report.

## What a report holds

- Which app it came from (web, api or worker), the release version and the environment.
- The error type, and the error message cleaned of anything that looks like an email address, IP address, file path or quoted value (`Key (email)=(sara@acme.com)` becomes `Key (email)=([removed])`).
- Stack frames: file, function and line only, with no variable values.
- The request id.
- The route pattern (`/api/v1/documents/:id`, never the real URL or query string), the method and the status code.
- For background work: the queue name and the job id.

A report never holds document text, file names, titles, email addresses, IP addresses, headers, cookies, request or response bodies, query strings, job data, local variables, breadcrumbs, user ids or the server's hostname. The request id links a report to the logs, which already keep the detail by id.

## Which errors are reported

Only unexpected ones: server errors (5xx), crashes nobody caught, and a job, event delivery or plugin job run that fails on its last try. 4xx answers, failures that are expected and already explained (such as "file can't be read"), and tries that will run again are not reported.

## Plugins

Plugin processes start with an empty environment and never see `SENTRY_DSN`. The worker reports a plugin's failed job run, crashed handler or failed hook for the plugin. It tags the report `plugin=<name>` and `plugin_version=<version>`, so plugin errors can be filtered apart from core bugs. The same allowed fields apply, but a plugin's report carries no message of the plugin's own: its reason is free text that may name anything, so the report says only which work failed ("A plugin job item failed"). A plugin's `ctx.log` lines are never sent.

## Telling the admin

When `SENTRY_DSN` is set, each app writes one info log line at start-up: "Error reports on: sending to <tracker host>". Settings → System shows "Error reports: Off", or "On, sent to <tracker host>", with one line on what a report holds and never holds. The README and the `compose.yaml` comment for `SENTRY_DSN` say the same.

## Considered Options

- **Sentry's official SDK, loaded only when `SENTRY_DSN` is set**: it is polished and handles source maps. But it adds about 85 MB to the api image and 115 MB to the web image even when it is off. Version 11 also collects request bodies, headers, cookies, local variables and job arguments by default, and its filter only checks key names, so document text could get out unless every collector is switched off by hand.
- **A hook only** (POST a plain JSON error to a URL the admin gives): light, but each admin would have to build their own bridge to a tracker.
- **Nothing in v1.0**: JSON logs with request ids cover much of the need, but error tracking was planned for v1.0.
- **Browser reporting**: the DSN would be fixed when the image is built, and every report would show the visitor's IP address and the pages they visited to the tracker.
