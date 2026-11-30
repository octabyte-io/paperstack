# A sandboxed plugin screen runs with scripts and forms only and can reach nothing but our page

The frame that shows a plugin screen that isn't official (see "A sandboxed plugin screen is one page per plugin, served by the api under the plugin's UI address") gets exactly two sandbox powers: `allow-scripts` and `allow-forms`. The same two are set on the frame tag our page draws and in the `sandbox` part of the CSP header the frame page is sent with, so the page stays locked even when opened straight in a tab. Nothing else is ever switched on: never `allow-same-origin` (on our own address, together with scripts it would let the frame lift its own sandbox), and never popups, dialogs, downloads or moving the main page. This matches the message bridge, which carries no links, downloads or dialogs.

`allow-forms` is on because without it browsers block a form before its submit event fires, so a plugin form handled in the plugin's own code (type a word, press Enter) would do nothing. The CSP's `form-action 'none'` still stops any form from sending anything anywhere.

The frame page's CSP denies everything and then allows a short list:

```
sandbox allow-scripts allow-forms; default-src 'none'; script-src 'sha256-<starter code>' 'sha256-<plugin UI file>'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; form-action 'none'; base-uri 'none'; frame-ancestors 'self'
```

Scripts are allowed only by the hashes of the page's two inline scripts. The api builds the page once at start-up, so it has the hashes at no cost, and this also blocks inline handlers such as `<img onerror>` that could be smuggled in through a document's text. `connect-src` falls back to `'none'`, so the frame can't fetch, open sockets or load anything from any server, ours included: the message bridge to our page is its only way out. A `Permissions-Policy` header on the page, and an empty `allow` on the frame tag, turn off camera, microphone, location, clipboard, fullscreen, payment and similar features.

There is no way to widen this policy, not per plugin and not by an admin, and the manifest has no field for it. A plugin that needs outside data gets it in its server code and hands it over through the bridge's `call`.

The web app gets a small CSP of its own on every page except `/api/*` (the api sets its own headers there, and the frame page must not inherit `frame-ancestors 'none'`): `frame-src 'self'; frame-ancestors 'none'; object-src 'none'; base-uri 'self'`. It doesn't limit the app's own scripts. Its `frame-src 'self'` is also the one wall against a frame moving itself (`location.href = 'https://elsewhere/?data'`): a sandboxed frame may always move itself, and nothing in the frame page can stop that (CSP's `navigate-to` was dropped and browsers never shipped it, `window.location` can't be replaced, and a `beforeunload` guard can neither stop a move nor show its prompt without `allow-modals`), so our page refuses to frame any address but its own.

## Considered Options

- **`allow-scripts` alone**: tighter on paper, but plugin forms would silently break, and `form-action 'none'` already gives the same safety.
- **`'unsafe-inline'` for scripts**: simpler, but it would let inline handlers run that a plugin renders from document text by mistake.
- **Outside sites listed in the manifest and approved by an admin (the Forge way)**: a new manifest field and a new approval screen, for a need the plugin's server code already meets.
- **A full CSP for the web app, scripts included**: Next.js would need per-request nonces, so every page would render fresh on each request. That is app-wide hardening, not something this frame needs.
