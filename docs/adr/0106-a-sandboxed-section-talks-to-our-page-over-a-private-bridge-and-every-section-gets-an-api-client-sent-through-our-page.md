# A sandboxed section talks to our page over a private bridge, and every section gets an API client sent through our page

A sandboxed plugin section is written exactly like a native one: the same `defineUI({ sections })` React component in the same UI file. PaperStack's frame starter code (see "A sandboxed plugin screen is one page per plugin, served by the api under the plugin's UI address") loads it, hands it React and the shared components, and feeds it the section props over the **message bridge** between the frame and our page. The bridge's messages are private to PaperStack, never a documented protocol, and both halves always come from the same PaperStack, so a bridge fix ships with PaperStack and no author rebuilds anything. What a plugin relies on (the props and the `api` client) stays covered by the manifest's one `paperstack` range.

## What travels

- **Our page to the frame**: the section props as plain data (the document snapshot, `person` with id, name, role and the page's `language`, `plugin`, and the list of actions the person's role holds, so `can(action)` answers at once inside the frame), plus the theme (light or dark). Afterwards, an update only when one of these changes: the document is read again, the person moves to another document, or the theme changes. The section then draws again with the new props.
- **The frame to our page**, and nothing else: `call` (one of this frame's own plugin calls; our page always sends it to this plugin and fills in the open document's id itself, so the frame never picks the plugin or the document), `api` (see below), `refresh`, `resize` (its content height; our page sizes the frame between 40 and 640 px, and the frame scrolls inside with a thin scrollbar past that; see "On a phone" below) and `toast` (plain text, drawn by our page outside the frame). There is no going to other PaperStack pages, opening links or tabs, downloads, clipboard or dialogs; any of these can be added later.

## The `api` prop, for every section

Every section, native or sandboxed, gets an `api` prop: the same typed `PaperStack` API client a plugin's server code gets, whose requests always go through our page. Our page adds `/api/v1`, the person's sign-in and the header naming the plugin, so every request is "never more than the person, never more than the plugin" (see "A sandboxed plugin screen calls the API as the person looking, narrowed by the plugin"), reads and changes alike. Our page refuses full addresses, other hosts and paths outside `/api/v1`. The plugin-call endpoint refuses requests that carry the plugin header, so a screen can't run another plugin's calls through `api`. This replaces "no direct API client for now" in "Plugin screens come from the SDK's `/ui` entry...": a native section's `api` is narrowed the same way, so the two modes still behave the same.

## Who is talking

Our page puts a one-time random code in the frame's address after the `#`, beside the section name, so it never reaches the server or the logs. The frame's first message is "ready", with that code and the bridge version (starting at 1). Our page accepts it only from that exact frame (`event.source`) with the right code, then hands the frame a private `MessageChannel` port, and from then on everything goes only over that port. That one message is posted with target origin `'*'`: the sandboxed frame's origin is opaque, and no other target origin can name it. This is safe because the window it goes to was checked first (`event.source` is that exact frame, and it said the one-time code), and it carries nothing but the port. Our page ignores every other message, and the frame accepts its port only from its parent window. Every message's shape is checked; a bad one is dropped and logged to the browser console under the plugin's name. Requests and answers are matched by a request id. A version our page doesn't know makes the section "Couldn't load".

## Limits

- Anything the frame sends is at most 64 KB, as for a plugin call's input. Answers to the frame are not capped by the bridge (a document's file text can be 1,000,000 characters).
- At most 20 `call` and `api` requests may wait at once per frame; more fail at once as "too busy". The server's per-person count for plugin screens still applies.
- Each request waits at most 30 seconds, then fails as "timed out".
- At most 3 toasts per 10 seconds; the rest are dropped. Only the latest `resize` counts, at most once per frame drawn.

## On a phone

Below the panel's own phone breakpoint, the details panel is a full-height sheet, so a 640 px frame could fill it and trap every swipe. There the top height is the smaller of 640 px and 60% of the panel's visible content height, never below 160 px, worked out again when the phone turns or the screen resizes; desktop keeps 40 to 640 px. Below its cap the frame is sized to its content and never scrolls, so swipes go to the panel; when it does scroll inside, a swipe past its end carries on to the panel (the frame page never blocks scroll chaining). The frame fills the section's width like a native section, and sections must work from 272 px wide; anything wider scrolls sideways inside the frame, never the page. The loading, frozen and crashed screens keep the section's last height but grow when their own content needs more room (a first load with no last height uses 96 px). `ConfirmDialog` grows the frame up to the cap and, at the cap, the starter code scrolls the box into view inside the frame only; its buttons wrap like `InlineConfirm`. A field focused inside the frame is brought above the phone keyboard by the browser alone. Only a sandboxed section has a height cap; a native section grows and the panel scrolls.

## Considered Options

- **A plain HTML page that talks to a public bridge script by hand**: a second way to write screens, with its own docs and tests, and a public message format we could never change.
- **`api` for sandboxed sections only**: native and sandboxed sections would differ, and Word count, which has no plugin call, would only work sandboxed.
- **Sending messages to the frame window without a private port**: every message would need the origin and sender checks again, and a frame that has no address of its own can only be sent to with `'*'`.
- **Letting the frame go to other pages, open links or download**: nothing needs these yet, and each one is another way out to guard.

## Amendment: sections draw on the document page

Plugin sections now draw on the document page's Details tab, not in the details panel (see "A document's and a plugin's full details live on their own page, and the details panel is a quick look"). The page has no panel of its own, so "On a phone" applies to the page instead: below the phone breakpoint a sandboxed section's top height is the smaller of 640 px and 60% of the page's visible height, never below 160 px, and a swipe past a frame's end carries on to the page. Everything else above is unchanged.
