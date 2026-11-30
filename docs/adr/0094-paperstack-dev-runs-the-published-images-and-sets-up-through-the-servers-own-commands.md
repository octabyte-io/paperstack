# paperstack dev runs the published images and sets up through the server's own commands

`paperstack dev` runs on a plugin developer's laptop and ships in its own npm package, `@octabyte-io/paperstack-plugin-dev`, which the scaffold adds as a devDependency next to the SDK. The `paperstack` command inside the server image is never shipped on npm, and the SDK stays free of Docker code (ADR 0074). Its Compose file is built into that package and written to a git-ignored `.paperstack/` folder in the project on every run. It is never a file the developer owns, so `npm update` carries every change a new PaperStack version needs. It runs the published api and web images at the exact version of the installed SDK, using an image Docker already has and pulling only when it is missing (ADR 0095), and refuses to start when the SDK and `paperstack-plugin-dev` versions differ (ADR 0043).

The ready-to-use setup (a throwaway organization, a fixed Owner login, and the plugin installed, turned on and its scopes approved) is made by running the image's own `paperstack setup` and `paperstack plugin install / enable` through `docker compose exec api`. These go through the local-only door into the running api (ADR 0087). Each start does only the steps still missing, so a new scope is approved and kept data is never wiped. The images carry no dev-only switch.

## Considered Options

- **A dev-only switch in the images** that makes a known Owner and turns plugins on at start-up (Grafana's anonymous admin and unsigned-plugin switches): simplest to start, but it ships a "make an Owner with a known password" path inside every production image, and skips the real lifecycle checks.
- **Acting like a browser from the laptop**: read the setup code from the api log, call setup, sign in, then install and enable over HTTP. This needs no server change, but it breaks whenever the log line changes, and signing in from a script needs the session and CSRF dance.
- **A Compose file the scaffold writes into the project**: easy to tweak, but every existing project keeps an old file and breaks when a new version needs a new setting.

## Consequences

- The server's `setup` and `plugin enable` must have a no-prompt form that approves all asked-for scopes, and must ship in the same release as `paperstack dev`. The plugin steps pass `--as` with the dev Owner's email (ADR 0089), so the dev audit log reads as that Owner, via the command line.
- A test checks that the Postgres, Valkey and Mailpit tags in the built-in Compose file match `compose.yaml` and `compose.dev.yaml`.
