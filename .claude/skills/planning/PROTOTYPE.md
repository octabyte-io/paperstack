# Prototypes inside `/planning`

A prototype answers one open question by giving the user something to react to. It is a question in the SKILL.md sense: you build it, show it, recommend a reading, and wait for the user's answer.

Pick the shape from the question:

- **"How should this look?"**: a UI prototype, below.
- **"Does this flow or state model make sense?"**: a logic prototype, below.

Either way it lives on a branch `prototype/<feature>`, in its own worktree, and never reaches `main`. Such a branch may be committed with the checks failing (`CODING_STANDARDS.md` rule 4). Keep it local unless the user asks for it to be pushed.

## UI prototype: a real page from real components

Build it at `apps/web/src/app/prototype/<feature>/page.tsx`, with its parts in `apps/web/src/components/prototype-<feature>/`. Let the prototype's path past the sign-in gate in `apps/web/src/proxy.ts`, on that branch only, so it opens without signing in or an api.

Read `docs/standards/web.md` and `apps/web/AGENTS.md` (written by `next dev`; this Next.js differs from what you know) first. The prototype uses the Frost theme's tokens and the components in `packages/ui` and `apps/web/src/components` as they are: glass only on the frame, solid content, side details in a floating panel from the right. A variant that needs a new colour, font or look is out of bounds.

**Fake data, no writes.** Feed the real components fixture data. Only the new part of the feature is new code; everything around it is the real screen, and nothing calls an endpoint that changes something.

**Variants side by side.** While the layout is still open, make two or three structurally different variants (different layout, hierarchy or primary action, not different colours), A, B and C, switched by `?variant=`.

**Show it.** Run `pnpm --filter @paperstack/web dev`, take screenshots of each variant in light and dark, at 1440px and 380px wide, into the scratchpad directory, and show them to the user with the page's address and your recommended variant and why. A plugin screen also needs a look in Reduce transparency.

**After the user picks.** Record the verdict in the spec (or on the `question` issue), naming the parts worth rebuilding. `/build` writes the real thing on `main` from that; it never merges the prototype branch.

## Logic prototype: real code, example inputs

A small script that runs the real code, or the proposed function or state shape, through the cases that are hard to reason about on paper: the happy path, the awkward edge case, and something that should be refused. Print the state after each step, in glossary words.

Show the user the cases and what each printed, with your reading, and wait. A state shape or reducer the user accepts may go into the spec as the one allowed snippet; the script is deleted once the spec is published.
