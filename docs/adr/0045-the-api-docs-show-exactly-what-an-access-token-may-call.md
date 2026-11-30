# The API docs show exactly what an access token may call, from a public file built beside the full one

An endpoint is either **public** (an access token may call it, it is shown in the API docs, and the `/api/v1` rules keep it from breaking) or **internal** (a browser-only step of PaperStack's own web app, such as setup, signing in or out, sessions, accepting an invite, password resets and changes, email verification and making access tokens; hidden from the docs, free to change, and refusing an access token). A route is public unless it carries an internal marker with a one-line reason. Internal routes keep their `/api/v1` addresses. The api build writes two files from the same controllers: the full `openapi.json`, from which web's types are generated, and a public file without the internal routes, which the docs page serves, the breaking-change check compares between releases and the api-client is built from. We chose this over one file in which the docs page hides marked routes, because then the raw document, the client and the breaking-change check would each need their own filter and would still show the internal routes. We also chose it over moving internal routes off `/api/v1`, which would rename about twenty routes and change web for no gain.

## Consequences

- One marker decides both things, so a developer can trust that everything on the docs page works with their token. If a part of the API is ruled out for access tokens (a scope decision), its endpoints become internal.
- `GET /me` is public, so a script can ask who it is calling as. `/api/health` and `/api/ready` are internal and belong to the install docs, not the API docs.
- A test holds the internal routes against an approved list, so nothing is hidden by accident.
- The document served at `/api/v1/openapi.json` (see the ADR on API docs being open to anyone) is this public file, not the full `openapi.json`.
