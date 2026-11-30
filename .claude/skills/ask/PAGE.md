# An answer as an HTML page

A page is for answers with a shape: a flow, layers, a state machine, many parts. Its layout *is* that shape, so the answer can be read at a glance. There is no fixed page template: design each page for the one answer it carries.

## Where it goes

Write one file, named for the question (`how-an-upload-becomes-searchable.html`), to the session's scratchpad directory if it has one, otherwise a temporary directory (`mktemp -d`). Never inside the repo: these pages describe the code as it is today and would go stale in the tree.

Then show it:

- if you have a tool that sends a file to the user (`SendUserFile`), send it with `display: "render"` so it opens in the output panel;
- otherwise open it in the browser (`open <file>` on macOS, `xdg-open <file>` on Linux) and print its absolute path.

Publish it as a claude.ai artifact (a private link) only when the person asks to share or keep it.

## Design it for the answer

Before writing any HTML, name the answer's shape in one word, then build the layout that draws it. Pick from these, or combine two when the answer truly has both:

| The answer's shape | Draw it as |
|---|---|
| A flow, a request's path, "step by step" | A numbered vertical sequence of steps joined by arrows; a fork (refused / allowed) splits into two columns |
| Several actors handing off (web → api → queue → worker → plugin) | Swim lanes: one column per actor, each step placed in its actor's lane |
| Layers or "what sits on what" | Stacked bands, top to bottom, each naming what it owns |
| A state machine, a lifecycle | State boxes with labelled transitions between them; the terminal states marked with status colour |
| Parts of a whole, "what is in X" | A grid of cards, grouped under short headings |
| A comparison or options | A matrix: options as columns, criteria as rows, the deciding cell highlighted |
| A history or ordering in time | A timeline with dated points |
| A verdict with a few reasons | One verdict card (yes / no / partly, in status colour) and its reasons beneath |

Size the page to the answer. A four-step flow is four steps and nothing else; do not add sections the answer has no content for (no empty "Background", "Summary" or "Notes" headings, no repeated intro). If a part of the page restates another, remove it.

## What it contains

- **The answer first**, at the top, in the same one or two sentences as the chat.
- **The picture**, drawn with HTML and CSS (or inline SVG for arrows between boxes that do not sit in a line). No image files and no charting library. Labels on the picture are a few words, not sentences.
- **Detail stays folded.** Each part opens, with `<details>`/`<summary>` or a click that shows a panel, for a sentence or two in plain words, the file (`apps/api/src/plugins/plugin-calls.ts:31`), and the ADR or glossary term behind it. Closed, the page shows only the shape and the labels.
- **Facts and opinion apart**: a recommendation sits in its own labelled box, short.
- **What was not checked**, if anything, in one line at the bottom.

## How it is built

One self-contained file: styles in a `<style>` tag, any script in a `<script>` tag, no external requests (no CDN, no fonts, no images), so it opens offline and works anywhere. It reads well at 380px and at 1440px, and in light and dark.

It uses the app's own Frost look, so it reads as PaperStack, not as a random web page. Start from these tokens, the values of `packages/ui/src/styles/frost-theme.css`:

```css
:root {
  --canvas: #eef2f7; --surface: #ffffff; --surface-2: #f7f8fa;
  --glass: rgb(255 255 255 / 0.7); --line: #e5e5ea;
  --ink: #1d1d1f; --ink-2: #6e6e73; --ink-3: #98989d;
  --accent: #0a6cff; --selected: rgb(10 108 255 / 0.1);
  --success: #248a3d; --warning: #b25000; --danger: #d70015;
  --radius-panel: 16px; --radius-ctl: 8px;
  --sans: 'Inter', ui-sans-serif, system-ui, sans-serif;
  --mono: 'Geist Mono', ui-monospace, monospace;
}
@media (prefers-color-scheme: dark) {
  :root {
    --canvas: #121417; --surface: #17181b; --surface-2: #1d1f23;
    --glass: rgb(28 30 34 / 0.75); --line: rgb(255 255 255 / 0.08);
    --ink: #f5f5f7; --ink-2: #a1a1a6; --ink-3: #7c7c82;
    --accent: #3b8cff; --selected: rgb(59 140 255 / 0.16);
    --success: #30d158; --warning: #ffb340; --danger: #ff453a;
  }
}
body { background: var(--canvas); color: var(--ink); font: 15px/1.55 var(--sans); }
code { font-family: var(--mono); }
```

The tokens stay fixed; the layout changes with the answer. Glass only on a top bar or a floating panel; content stays on solid `--surface` cards. Side details open in a floating panel from the right. One accent (`--accent`), status colours only for status, sentence case, thin scrollbars, no decoration, and motion only where it helps follow a step.
