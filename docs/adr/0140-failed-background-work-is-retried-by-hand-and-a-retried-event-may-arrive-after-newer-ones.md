# Failed background work is retried by hand, and a retried event may arrive after newer ones

Settings → System lets the Owner and Admins retry failed thumbnails, failed file-text reading and failed event deliveries, one at a time or all of a queue at once. This changes ADR 0049's "nothing retries them by hand". A retried event delivery goes back to waiting with 5 fresh tries, ahead of newer events of its document still waiting for that handler but after those already delivered. So for that handler it can arrive after newer events. We accept this because holding a retry until the document has no newer events would almost never let it run, and handlers must already cope with an event arriving twice. Plugin handlers should re-read the document rather than trust an old event's data, and the plugin docs say so.

## Consequences

- A retried event is no longer finished, and its 30-day keep starts again once every handler is done or failed. A delivery for a plugin that is off or held off can't be retried.
- Retrying a thumbnail or file-text job that gave up for good first clears the version's "gave up" mark (its failed thumbnail time, or its failed file-text row), then runs the job again with 5 fresh tries. Without that, the job would see the mark and do nothing.
- Failed thumbnail and file-text jobs are kept 30 days (at most 10,000 per queue), not 7, so jobs, events and job runs share one "kept 30 days" rule. While a failed job is kept, the catch-up skips its version, so a passing failure heals through Retry, or by itself once the job is cleaned up after 30 days.
- A single Retry records one audit entry (`version.thumbnail_retried` or `version.text_reading_retried` about the document, `event.delivery_retried` about the organization). "Retry all failed" records one `queue.failed_retried` entry with its retried and skipped counts. No event is sent for a retry.
