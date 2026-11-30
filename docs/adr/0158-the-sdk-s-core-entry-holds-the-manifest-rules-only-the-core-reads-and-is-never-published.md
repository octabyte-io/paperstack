# The SDK's `/core` entry holds the manifest rules only the core reads, and is never published

The SDK's `/manifest` entry exported helpers that only the api and the web app use, such as `misfitLine`, `runValueOf`, `levelOfNeeds` and `roleHolds`. No plugin, template or guide page uses them, but every export of a public entry is promised until 2.0 (ADR 0136), so they would have frozen at 1.0. They now live in a `/core` entry beside the others. The SDK's `package.json` lists it in `exports`, which the workspace reads, and leaves it out of `publishConfig.exports`, which pnpm writes in place of `exports` when it packs and publishes the SDK. So the api and web import it like any other entry, and no plugin can, because npm's copy has no such entry. `pnpm deploy`, which builds the api and web images, keeps the workspace's `exports`, so the images still find it. The API reports read `publishConfig.exports`, so `/core` gets no report and may change in any release. The code stays where it is, next to the manifest rules it shares, so `checkManifest` and the test environment keep using it directly.

## Considered Options

- **A private `@paperstack/*` package for the helpers**, as for the limits and the document rules: the helpers lean on the manifest types and schemas inside the SDK, so the package would import the SDK and the SDK the package, and `/manifest` would need an esbuild bundle like `/testing` to keep the package's name out of what is published.
- **Leave them in `/manifest`**: simplest, but it freezes names nobody outside PaperStack uses.
- **Mark them `@internal`**: the promise covers every export, with no "you shouldn't have imported that".

## Consequences

- An export only the core needs goes in `/core`, never in a public entry.
- The published SDK still ships `dist/core/`, unreachable without a deep path that its `exports` refuses.
- A test checks that the published entries are exactly the promised ones and that the workspace's `exports` add only `/core`.
