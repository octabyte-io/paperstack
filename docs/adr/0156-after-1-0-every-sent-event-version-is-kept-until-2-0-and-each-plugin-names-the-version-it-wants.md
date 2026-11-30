# After 1.0 every sent event version is kept until 2.0, and each plugin names the version it wants

From 1.0, when an event name gets a new version, PaperStack sends the old and the new version side by side, and each listener gets each change once, in the one version it chose. A plugin chooses in its manifest: a bare name such as `"document.moved"` means the version that was sent at 1.0, forever, and `"document.moved@2"` picks a newer one; the handler's type is then exactly that version, not every version of the name. Built-in handlers never choose: they always take the newest version and are changed in the same release that adds it. Both copies of one change carry the same event `id`, so "skip an id already seen" still works and an audit entry still sends one event (ADR 0041). This replaces ADR 0054's "only the newest version is sent" for 1.x and ADR 0067's "a plugin never lists a version"; the rest of both stands.

## Consequences

- A version that is sent in any 1.x release keeps being sent for all of 1.x and may stop only at 2.0. The catalogue and the API docs mark it "replaced by version N" rather than "no longer sent", and `paperstack build` / `paperstack dev` warn a plugin that still listens to it.
- No event name and no sent version may stop being sent in 1.x. The allowed-breaks file no longer excuses it after 1.0, and the release check fails when a version that was sent becomes no longer sent.
- In 1.x the only outside readers of events are plugins: there are no webhooks and no API to read events. A later webhook follows the same rule, a version chosen per event name.
- Left to the spec: how the versions of one change are stored, what a plugin gets for deliveries still waiting when it switches version, the warning wording, and the release check's new rule.

## Considered Options

- **Keeping the before-1.0 rule (the new version replaces the old at once)**: breaks every plugin listening to that event in the middle of 1.x.
- **Every listener gets every version**: each plugin author would write the same "skip the copy I don't want" code, and every change would do twice the work.
- **A version required on every manifest entry from 1.0**: every plugin built before or at 1.0 would have to change for nothing.
- **The version taken from the plugin's lowest `paperstack` version** (like Stripe's account pin): raising the range would quietly change what a plugin receives.
- **Stopping an old version after a few minor releases**: still a break inside 1.x; the number of versions stays small enough to keep them all.
