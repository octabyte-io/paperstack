# Metrics are served on their own port in the api and worker, off by default, with fixed labels and no ids

The api and the worker each serve Prometheus metrics at `/metrics` on a port of their own, never under `/api` and never through web. Metrics stay off until `METRICS_PORT` is set (for example `9464`). Both apps then listen on that port inside their own container, and `compose.yaml` does not publish it: Prometheus reads them over the private network at `api:9464` and `worker:9464`. An optional `METRICS_TOKEN` makes a scraper send `Authorization: Bearer <token>`. An access token never opens metrics, because access tokens belong to one organization's data, not to the whole install. web serves no metrics.

We chose a port of its own because web forwards every request under `/api` to the api, so `/api/metrics` would be open to anyone who can reach the sign-in page, and the worker has no address outside its container (its health address answers on 127.0.0.1 only).

## Who reports what

The api reads the queue numbers each time Prometheus asks. These are the same waiting, running and failed counts that Settings → System shows, plus the plugin job run counts and whether the queue server can be reached. Queue numbers come from this one place, so they are never counted twice when several workers run, and they keep working while the worker is down. The worker reports only its own work: how many pieces finished, how they ended and how long they took. These counts add up across workers.

We use our own `paperstack_` names, not BullMQ's built-in exporter. Its states (active, delayed, prioritized, waiting-children) don't match the System page, and it covers only the two job queues.

## The metrics

Both apps: prom-client's Node and process defaults, and `paperstack_build_info{app, version}` = 1.

api:

- `paperstack_http_requests_total{method, route, status}`
- `paperstack_http_request_duration_seconds{method, route}`, a histogram with about 10 buckets. Health checks and the metrics address are not counted.
- `paperstack_queue_items{queue, state}`: `queue` is `thumbnails`, `file-texts` or `event-deliveries`; `state` is `waiting`, `running` or `failed`. Event deliveries have no `running`.
- `paperstack_queue_oldest_waiting_seconds{queue}`
- `paperstack_plugin_job_runs{plugin, state}`, where `state` is waiting, running or failed.
- `paperstack_queue_server_up`, 1 or 0.

worker:

- `paperstack_work_finished_total{queue, outcome}`, where `outcome` is `done`, `retrying` or `gave_up`.
- `paperstack_work_duration_seconds{queue}`, a histogram.
- `paperstack_plugin_job_items_finished_total{plugin, outcome}`
- `paperstack_plugin_job_item_duration_seconds{plugin}`

## Labels

Only these labels are allowed: `app`, `version`, `method`, `route`, `status`, `queue`, `state`, `outcome` and `plugin`. `route` is the route pattern (`/api/v1/documents/:id`), never the real path. A request that matches no route is `unmatched`. A metric never carries an id (user, document, version, request, job or event), a real path, a file name, a title, a tag, an email address, an IP address or an error message. A test checks every series against this list. Plugin names are allowed because only an admin installs plugins, so there are few. This keeps the series count to a few thousand and keeps the logs' "ids only" rule (ADR 0130) even stricter: metrics hold no ids at all.

## Telling the admin

When `METRICS_PORT` is set, the api and the worker each write one info log line at start-up: "Metrics on: port <n>", saying whether a token is required. Settings → System shows "Metrics: Off" or "On, port <n>". The README and the `compose.yaml` comment say the same. This matches error reports (ADR 0127).

## Considered Options

- **`/metrics` on the main address, like Gitea**: one address to remember, but in PaperStack that address is web, which would hand the numbers to anyone, and the worker has none.
- **Token always required**: safer on a shared Docker host, but extra setup for most installs, where the private network already keeps the port out of reach.
- **An on/off setting with a fixed port**: two ideas where one setting does both.
- **The worker reports the queue numbers**: they would vanish exactly when the worker is down, and would repeat once per worker.
- **BullMQ's `exportPrometheusMetrics()`**: free, but its words differ from the System page, and it misses event deliveries and plugin runs.
