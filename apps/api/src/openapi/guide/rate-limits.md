# Rate limits

Two kinds of limit answer with `429 Too Many Requests`:

- `429 rate_limited`: the flood limit. Too many calls in one minute.
- `429 too_many_attempts`: a brake. Too many tries of a guarded step.

Both answers carry a `Retry-After` header: the number of seconds to wait. Wait at least that long before trying again; calling sooner only fails again.

All your tokens share one count, kept apart from your own use of the web app in a browser. So a runaway script can't lock you out of the web app, and more tokens don't give a script more calls. A plugin's calls have counts of their own in each organization, with the same numbers, apart from every person's.

By default the flood limit allows, per person:

| What     | Calls a minute |
| -------- | -------------- |
| Any call | 1000           |
| Uploads  | 100            |
| Searches | 120            |

An admin may change these numbers on their install, so don't hard-code them: back off when you get a `429`.
