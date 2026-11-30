# The plugin scaffold is published as unscoped `create-paperstack-plugin`

The scaffold that starts a new plugin project is published to npm as `create-paperstack-plugin`, without the `@octabyte-io` scope. This is the one exception to ADR 0043's rule that every public package goes under that scope. npm only runs `npx create-paperstack-plugin my-plugin` and `npm create paperstack-plugin my-plugin` for a package with exactly that plain name, and the first design promised that short command. A scoped package would need `npm create @octabyte-io/paperstack-plugin`. ADR 0043 chose the scope so that strangers can't take our names. That risk doesn't apply here: the plain name was free, and nobody can take it once it's ours. Everything else in ADR 0043 still applies to the scaffold: it has the same version as PaperStack and is published from `release.yml` through trusted publishing.

## Considered Options

- **`@octabyte-io/create-paperstack-plugin`**: follows the rule, as Grafana's `@grafana/create-plugin` does, but the command people type is longer and harder to remember, and the spec's example would have to change.
- **Both, with the plain name only handing over to the scoped one**: two packages to publish and keep in step for no real gain.

## Consequences

- The first version is published by hand, and its trusted publisher is added, the same way as the other public packages (ADR 0043).
- Any other public package still goes under `@octabyte-io`. Only a package that npm requires to have a plain name earns this exception.
