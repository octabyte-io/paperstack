# Roles are checked by our own guard, and every endpoint names its action

The api checks roles with its own code, not a library: a role-to-actions table kept in `apps/api`, and a label on every signed-in endpoint saying what it needs, either `@Needs('<action>')` (for example `team.changeRole`) or `@AnyRole()` for what anyone signed in may do (their profile, `GET /me`, their own sessions, signing out). The existing global sign-in guard checks the role right after the session, so the two checks can't run in the wrong order. The api refuses to start if a signed-in endpoint carries neither label, so a new endpoint can't quietly be open to every role. A refused role gets `403 not_allowed` ("Your role doesn't allow this."), which never names the missing action or role.

## Considered Options

- **The official `@nestjs/authorization`** (deny by default, `@Can()` policies): at the time it was a 0.1.0 release a few days old, and it expects `@nestjs/authentication`, a full sign-in stack that would duplicate ours. Its guard also has to run after sign-in, and in the wrong order every check sees a guest.
- **CASL**: the same rules can run on web and api, and its per-object conditions suit folder and document permissions later. But it has no Nest or Drizzle glue, so we'd write the glue either way, for rules we don't have yet. The action names chosen now can carry over if per-document permissions bring it in.
- **A shared package holding the table, imported by web too**: packages the api imports need their own build step (see the ADR on Zod schemas), and web asking the api what the caller may do can never disagree with it.

## Consequences

- Checks that depend on the person being acted on ("nobody changes the owner", "nobody changes their own role") live in the services, with their own codes such as `403 owner_protected` and `403 own_role`. The guard only answers "does this role hold this action?".
- The database backs the one-owner rule itself: only one `owner` membership per organization. Roles stay a text column with a check rather than a Postgres enum type, so adding a role later only changes the check.
- Role refusals are always `403`, never a pretend `404`: they guard fixed addresses such as the team list, which hide nothing.
