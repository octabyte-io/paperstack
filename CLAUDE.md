# PaperStack

A self-hosted document management system: a NestJS api and worker (`apps/api`), a Next.js web app (`apps/web`), shared packages (`packages/`) and plugins (`plugins/`), in one pnpm workspace.

## Read before changing code

- `GLOSSARY.md`: use its terms in code, screens, docs, tests and issues, and never the words it lists under _Avoid_.
- `docs/adr/`: the decisions and why. Read the ones for the area you change; if your change contradicts one, say so instead of silently overriding it.
- `CODING_STANDARDS.md` and the area file in `docs/standards/`.

## How work moves

Four skills in `.claude/skills/`:

- `/planning`: a rough idea → an approved `spec` issue and its tickets, asking me every decision. It only decides; it never writes the feature.
- `/build`: a spec's tickets → tested commits in one pull request, merged to `main` once its checks pass, then the issues closed.
- `/fix`: a bug → a failing test, the fix merged to `main` through a pull request, and the issue closed.
- `/ask`: a question about the code, answered plainly; it only reads.

For a very small change, skip spec and tickets and make it directly (judge by the problem). Issues live in GitHub Issues; `CONTRIBUTING.md` lists the labels.

## If you are an outside contributor

The skills and the rules below are the maintainer's. They open pull requests from branches of this repo and merge them once the checks pass, which you can't: work on a branch of your fork and open a pull request, as `CONTRIBUTING.md` says.

## Working with me

- Code standards: follow `CODING_STANDARDS.md` and the area file in `docs/standards/` (api, web, packages); the pull request's checks run `pnpm check`.
- When asking me anything, use simple everyday words, give a real-world example so the choice is easy to picture, and always give your recommendation with a short reason.
- Every change reaches `main` through a pull request, never a direct push: GitHub runs the checks on it, and once they pass you merge it yourself (rebase, no human review), as `.claude/skills/build/PULL-REQUEST.md` says. Prototypes, research notes and experiments stay on side branches that are never merged.
- Never reference GitHub issue/PR numbers or links in repo files (code, docs, ADRs, glossary, comments). The files must make sense on their own, whatever happens to the issue tracker. Write the needed content inline instead.
- GitHub Actions runs the checks (`checks.yml`, the parts of `pnpm check` side by side, about 10 minutes) on every pull request and at release; that is the gate. `pnpm check` keeps working locally, but the pre-push hook no longer runs it.
- UI design direction: the "Frost" glass look on a familiar DMS layout (Paperless/Drive-style), light, dark and system mode on every screen. Glass only on the frame (bars, sidebar, menus, floating panels); content stays solid. Side details open as a floating panel from the right, never by splitting the page. Thin scrollbars.
- Styling: use Tailwind utility classes whenever possible; write raw CSS only where Tailwind can't (e.g. theme tokens and custom utilities in the shared stylesheet).
- Docs: server instructions go in their own page in `docs/guide/server/` (listed in its `README.md`; a new setting also in `.env.example` and `settings.md`, a new command in `command.md`), never in README.md, which stays a short front page.
- In chat (not repo files), whenever you mention a GitHub issue, give its name and its number, e.g. "Code checks (#17)". When a ticket or question is finished, announce it loudly (e.g. "✅ TICKET COMPLETE: <name> (#n)") and always name the next one to take, with its number.
- Every subagent or parallel agent (implementers, explorers, reviewers, workflow agents) runs on Opus 5.5: pass `model: "opus"` when starting it.

## Design skills

Turned on for everyone in `.claude/settings.json` (Claude Code offers to install them when you trust the folder); nothing is copied into `.claude/skills/`.

| Plugin            | From                                   | Use it for                                                                |
| ----------------- | -------------------------------------- | ------------------------------------------------------------------------- |
| `frontend-design` | Anthropic's official marketplace       | Building distinctive, production-grade screens                            |
| `ui-ux-pro-max`   | `nextlevelbuilder/ui-ux-pro-max-skill` | Looking up UI/UX styles, palettes, font pairings and patterns             |
| `impeccable`      | `pbakaus/impeccable`                   | `/impeccable polish`, `audit`, `critique` and other design passes         |
| `emil`            | `emilkowalski/skills`                  | Animation and design engineering: `animate`, `review-animations` and more |

PaperStack's own design system wins over any skill: the Frost direction and styling rules under **Working with me**, and `docs/standards/web.md`. Use a skill's advice only where it fits them.

`impeccable` adds session-start and after-edit hooks; turn them off with `/impeccable hooks off`.

## Memory

Important memory lives in this repo so it travels to any computer; local memory (`~/.claude/projects/...`) is only for the rest. Choose carefully and keep repo memory short: no clutter, no unrelated changes.

- **Save in the repo** (durable, project-wide, not derivable from the code):
  - How I want you to work, and standing project rules → a one-line bullet under **Working with me** above.
  - Domain terms → `GLOSSARY.md`; architectural decisions and their reasons → `docs/adr/`.
  - Update an existing line rather than adding a near-duplicate; delete lines that become wrong.
- **Save locally only** (or not at all): temporary or in-progress notes, session state, anything specific to this computer, and anything easily re-derived from the code, git history, or the issue tracker.
