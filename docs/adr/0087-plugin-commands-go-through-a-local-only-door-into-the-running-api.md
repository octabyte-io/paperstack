# Plugin commands go through a local-only door into the running api

`paperstack plugin ...` and `paperstack setup` (first-run setup), run inside the api container, don't start the api's code in a process of their own the way the worker and `paperstack-admin` do (ADR 0024). They send the same requests Settings → Plugins and the setup page send to the running api, through a socket file only inside the api's container that only the app's user can open, and the api handles them with the very same handlers: the plugin change lock, the migrations lock (ADR 0066), the hook request to the worker and "worker down is refused" (ADR 0070), the held-off and "Needs approval" refusals and the audit entries are shared, never copied. Only the "who is acting" step differs. We chose this because the api reads the plugins folder and works out which plugins are held off only when it starts (ADR 0064), so a separate process would see a folder and holds that can differ from what Settings shows, and would need its own read-only way to work out the holds.

The door lets in only a fixed list, by operation: `listPlugins`, `getPlugin` and `getPluginDataSize` (the reads the commands show and ask from), `installPlugin`, `enablePlugin`, `approvePluginScopes`, `disablePlugin`, `uninstallPlugin`, `deleteKeptPluginData` (the delete half of uninstalling, for data kept from an earlier uninstall, ADR 0082), and first-run setup. Everything else is refused there, public endpoints included. The api decides that a request came through the door from the listener it arrived on, never trusting a header, and needs no password or token, since opening the file takes a shell in the api's container; no access token ever manages plugins (ADR 0077). The command sets no time limit of its own: it waits as long as the api does, including the api's wait for a hook, and on Ctrl+C the change finishes or fails on the server as if a browser tab were closed.

## Considered Options

- **The api's code in a one-off process calling the lifecycle directly** (like `occ` or `gitea admin`): works with the api stopped, and every lock is already in PostgreSQL, but it reads the plugins folder fresh and so can disagree with the running api and worker about what is installed and held off.

## Consequences

- The plugin commands need the api running. With the api stopped, or under `docker compose run --rm api paperstack ...` where no api runs, the command refuses and says to start the api and use `docker compose exec`. The rescue commands (`reset-password`, `reencrypt-secrets`) keep talking to the database directly and work without the api.
- A check added to a lifecycle step (say, plugin dependencies) reaches the web and the command line at once.
