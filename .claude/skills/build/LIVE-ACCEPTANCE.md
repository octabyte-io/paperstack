# Live acceptance on a throwaway install

A spec's live acceptance runs on **this computer**, against a real install built from the build branch: `compose.yaml` under a Compose project of its own. `pnpm smoke` already proves the install in general; this walk proves the spec's own criteria.

Write every setting, credential and log for the walk to the scratchpad directory, never the repo. Never touch the dev stack (`paperstack-dev`), the smoke stack (`paperstack-smoke`) or any other project on the computer.

## 1. Preflight

- `docker info`. No reachable Docker daemon means the walk is not runnable here: record every live criterion as not runnable, with that reason, and go back to [`SKILL.md`](SKILL.md).
- `docker compose ls --all`, `docker volume ls` and `docker image ls`, so cleanup removes only what the walk made.
- A free port for web. `pnpm check`, `pnpm smoke` and the walk do not run at the same time.

## 2. Start the install

Copy `.env.example` to the scratchpad and set `SECRETS_KEY` there to a fresh `openssl rand -hex 32`. Then, from the repo:

```bash
WEB_PORT=<free port> docker compose -p paperstack-live-<spec> -f compose.yaml --env-file <scratchpad>/live.env up -d --build --wait
```

The build tags the images with the names in `compose.yaml`. When the images under those names were there before the walk, note their ids so cleanup can tag them back. Set `PLUGINS_FOLDER`, `OCR_LANGUAGES_FOLDER` and `BACKUPS_FOLDER` in `live.env` to folders made in the scratchpad: their defaults are folders next to `compose.yaml`, and `./plugins` there is the repo's own source. Put a built plugin the walk needs in that plugins folder. Email goes to a Mailpit of the walk's own, and the AI plugin talks to the fake AI server `compose.smoke.yaml` uses, never a paid service.

Read the setup code from `docker compose -p paperstack-live-<spec> -f compose.yaml --env-file <scratchpad>/live.env logs api`, and set up the owner with a generated password kept in the scratchpad.

## 3. Walk

Drive each criterion through the product's own surface, in the order the spec lists them:

- **The api** over web's port (`/api/v1/...`), with the owner's session cookie or an access token, and with a second user of a lower role when the criterion is about who may do it.
- **The browser** for what a person sees: Playwright's Chromium, as `apps/web/browser-tests` does, in light, dark and Reduce transparency when the criterion is about a screen. Without Chromium, prove the flow through the api and record the criterion as passed through the api, unproven in a browser.
- **The `paperstack` command** inside the api container, and the worker's and api's logs, for jobs, plugins, backups and upgrades.
- **Not runnable here**: a proof that needs a paid service, a real mail provider, a public domain with a certificate, or a credential the user has not given in this run. Record each with its reason and move on.

A criterion is **passed** only on observed evidence (a command's output, an answer's body, a screenshot). Keep that evidence, with secrets redacted, for the ticket's closing comment.

## 4. Clean up

`docker compose -p paperstack-live-<spec> -f compose.yaml --env-file <scratchpad>/live.env down --volumes`, stop anything else the walk started, and put back or remove the image tags it changed. The walk is done when a second preflight matches the first.
