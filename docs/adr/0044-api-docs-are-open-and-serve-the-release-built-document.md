# API docs are open to anyone and serve the document built at release time

The api serves the docs page at `/api/docs` and the OpenAPI document at `/api/v1/openapi.json`, reached through web's forwarding of `/api`. Both are open to anyone who can reach the install, with no sign-in and no setting to turn them off: the document is the same for every install and already public in the source code, tools that fetch it cannot sign in with a session, and every real call still needs a token. The document served is the exact public OpenAPI file (without internal endpoints, see the ADR on the API docs showing exactly what an access token may call) built at release time and shipped in the api image, so every install of a version shows the very contract the release's breaking-change check compared and the typed client is built from.

## Considered Options

- **Docs only for signed-in people**: hides nothing that is not already public, and blocks client generators and scripts that fetch the document.
- **A setting to turn the docs off**: hiding the page does not hide the endpoints; a self-hoster who wants it hidden can block the path in their own proxy.
- **Building the document when the api starts**: could show the install's own upload limit and allowed types, but would differ from the checked contract and cost a preview-mode boot on every start.
- **A web page inside the app frame**: web never uses page paths under `/api`, and the docs tool is served by the api.

## Consequences

- The public OpenAPI file is added to the api package's shipped files.
- Install-specific values in the document (upload size limit, allowed file types) are the defaults; the docs say in words that an install may set its own.
- The app links to the docs from the user menu ("API docs") and the Access tokens page only, each opening a new tab.
