# web standards (`apps/web`)

Read [CODING_STANDARDS.md](../../CODING_STANDARDS.md) first; these rules add to it.

- **Always build reusable components.** Generic UI (button, content card, app shell) goes in `packages/ui`; components only this app uses go in `apps/web/src/components`.
- **Pages only compose components.** A page wires data to components; markup and styling live in the components.
- **Server components by default.** Add `'use client'` only to the components that need interaction.
- **Style with Tailwind classes.** Use the Frost theme tokens (`bg-glass`, `bg-surface`, `text-ink`, `rounded-panel`, …), never hard-coded colours. Raw CSS only where Tailwind can't do it (theme tokens and custom utilities in the shared stylesheet). One exception: a plugin UI file (such as `plugins/auto-tag/src/ui.tsx`) draws with the SDK's Frost components and styles the rest inline on the app's CSS variables (`style={{ color: 'var(--ink-3)' }}`), since its own Tailwind classes aren't in the page's stylesheet.
- **Glass only on the frame** (bars, sidebar, menus, popovers, floating panels); content stays on solid surfaces. Side details open as a floating panel from the right, never by splitting the page.
- **Every screen works in light, dark and system mode**, and with Reduce transparency on.
- **The web app never talks to the database.** It reaches the api only through `/api` (the forwarding handler) or, on the server, directly on the private network.
- **No `NEXT_PUBLIC_` settings, ever:** they freeze into the image. Settings are validated at boot like the api's.
- **No page path starts with `/api`;** that path belongs to the api.
