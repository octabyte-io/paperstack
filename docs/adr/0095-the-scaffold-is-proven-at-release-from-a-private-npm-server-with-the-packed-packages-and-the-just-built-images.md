# The scaffold is proven at release from a private npm server with the packed packages and the just-built images

The scaffold lives in `packages/create-paperstack-plugin`, and `paperstack dev` and `paperstack build` live in `packages/plugin-dev` (published as `@octabyte-io/paperstack-plugin-dev`). The starter project is a real folder of files, `packages/create-paperstack-plugin/template/`, with a few blanks such as `{{name}}` filled in when the scaffold runs. The template names no version: the scaffold writes its own version for the SDK and the dev package and works out the manifest range (`>=0.<minor>.0 <0.<minor+1>.0`) from it, so `pnpm release` needs no new edits. The template's `typescript` pin is checked against the repo's own version by a test.

`pnpm check` scaffolds the template into a temporary folder linked to the workspace SDK, type-checks it and runs its example test (`npm test`), so an SDK change that breaks the starter fails in its own commit. It also runs the scaffold's and the dev package's own tests (names, flags, no-keyboard behaviour, refusing a folder that isn't empty, the versions written, the generated Compose file and its localhost-only ports, which restart a change needs, the build output, refusing a mismatched SDK) and `package:check` for both packages.

The workspace can't show that an outside developer gets a working project, so the release workflow runs `pnpm scaffold-check` (`scripts/scaffold-check.ts`, also runnable on a laptop) as its own step after the smoke test and before anything is pushed. On Node 24 with npm, it:

- starts a private npm server (Verdaccio, pinned image) that passes outside libraries through from npm, and publishes the packed api client, SDK, dev package and scaffold to it;
- runs `npx create-paperstack-plugin my-plugin --yes` against it, then `npm run typecheck`, `npm test` (without PGlite) and `npm run build`, and checks the shape of `build/my-plugin/`;
- fails if any packed package names a private `@paperstack/*` package;
- starts `npm run dev` on the images this job just built, waits for the ready block, signs in as the dev Owner through the api and sees the plugin on;
- uploads a document and sees "New document: <title>"; edits `src/events.ts` and sees only the worker restart and the new line; edits `manifest.json` and sees the api and worker restart;
- clicks "Say hello" in Chromium and sees "Hello from my-plugin" (needs sandboxed plugin screens, which ship in the same release);
- stops with Ctrl+C and checks the containers are gone and the data is kept, then checks `--fresh` wipes it.

pnpm and yarn are not checked; only npm is promised.

## Considered Options

- **Install from the tarballs by rewriting the scaffolded `package.json`**: no extra server, but it skips `npx`, normal version matching and the scaffold's own install, which are exactly what an outside developer goes through.
- **Check after publishing to npm**: tests the real thing, but a broken scaffold would already be public, and npm versions can't be taken back.
- **Run the full check in `pnpm check`**: catches more on every push, but needs Docker, images and a browser, too slow and costly for every push.

## Consequences

- `paperstack dev` uses an image of the right version when Docker already has it and pulls only when it is missing (Compose's `missing` pull policy), so the release check runs the images it is about to push, and a developer with the images already downloaded can start offline (ADR 0094 corrected).
- `scripts/publish-packages.ts` publishes the api client, the SDK, the dev package and the scaffold last, all after the images are pushed, so nobody can run a scaffold whose versions aren't on npm yet.
- When implemented, `docs/security-checks.md` gains a line: the dev stack publishes ports on 127.0.0.1 only, proven by the dev package's Compose test (`pnpm check`) and the release check.
