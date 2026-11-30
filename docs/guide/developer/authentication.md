# Authentication

Every call to PaperStack's API is signed in, and what it may do follows from who is calling. There
are three ways a caller is signed in:

| Who calls              | Signed in with                            | May do                                                     |
| ---------------------- | ----------------------------------------- | ---------------------------------------------------------- |
| A script               | An access token a person made (`pst_…`)   | What that person may, narrowed to the token's scopes       |
| A plugin's server code | The plugin's own one-hour token (`psp_…`) | What the plugin's approved scopes allow, on what it sees   |
| A plugin's section     | The sign-in of the person looking at it   | Never more than the person, and never more than the plugin |

## Access tokens

A script calls with an access token. Any person makes one on the **Access tokens** page in
PaperStack: they give it a name, pick its scopes and when it expires, and copy it right away,
because it is shown only once. The token acts as that person, in the organization they made it
in, and never does more than they may: a Viewer's token can't upload, whatever its scopes. Send
it in the `Authorization` header of every call, `Authorization: Bearer pst_…`, never in the
address. Revoking the token on the same page ends it at once.

A few steps only the web app takes in a browser, such as signing in, refuse every token with
`403 not_for_access_tokens`. The API docs at `/api/docs` say, for each endpoint, which scope it
needs; their Signing calls page has the details.

## The plugin's own token

A plugin's server code (its handlers, jobs, calls and hooks) calls as the plugin itself, through
`ctx.api`. PaperStack makes the plugin a token of its own for each organization, `psp_…`, that
lasts one hour, and makes a fresh one before it runs out. `ctx.api` carries it: your code never
sees, stores or passes a token, and the token is shown nowhere. Turning the plugin off ends its
tokens at once.

- It may do what the plugin's approved scopes allow, read fresh on every call, on every folder and
  document that isn't limited (see [What a plugin sees](how-a-plugin-works.md#what-a-plugin-sees)).
- It never acts as a person: endpoints about the person calling, such as `GET /me`, and browser-only
  steps answer `403 not_for_plugins`.
- The audit log names the plugin as the doer of its changes.
- Its calls count against limits of its own, apart from every person's.

## A section calling as the person looking

A plugin's section, tab or settings section gets an `api` client in its props (see
[Section props](ui-extensions.md#section-props)). It holds no token: PaperStack's page sends each
call with the browser sign-in of the person looking, naming the plugin. The call may then do only
what all of these allow: the person's own rights, the plugin's approved scopes, and what the
plugin sees. So a section never shows a person more than they could see themselves, and never more
than the plugin may. PaperStack checks on every call that the plugin is still on. Like the
plugin's token, it gets `403 not_for_plugins` at endpoints about the person; what the section needs
to know about them comes in its props.

A sandboxed section has no network at all: these calls are the only way it reaches PaperStack.

## Which scopes to ask for

A plugin asks for scopes in its manifest's `scopes`, and a person picks them for an access token.
They are the same nine:

| Scope             | What it allows                                        |
| ----------------- | ----------------------------------------------------- |
| `documents:read`  | See, list, search, download and preview documents.    |
| `documents:write` | Upload, edit and trash documents, and add versions.   |
| `folders:write`   | Make, rename, move and delete folders.                |
| `tags:write`      | Make, rename and delete tags.                         |
| `fields:write`    | Make, change and delete fields and their options.     |
| `access:write`    | Choose who may see and change a folder or a document. |
| `trash:delete`    | Delete documents in the trash for good.               |
| `team:read`       | List the team's people and open invites.              |
| `audit:read`      | Read the audit log.                                   |

- **Ask for the fewest that do the job.** The Owner or an Admin reads the list before turning your
  plugin on, and a short one is easier to trust. The API docs name the scope each endpoint needs.
- **Every `:write` scope, and `trash:delete`, also allows what `documents:read` does**, so a plugin
  that tags documents needs `documents:write` and `tags:write`, not `documents:read` too.
- **Events need a scope too.** Document, version, folder, tag, field, option and access events need
  `documents:read` (or a scope that includes it); invite, membership and organization events need
  `team:read`. A manifest listing an event its scopes don't cover is refused at install.
- **A new scope in a new version waits for approval.** Until an Owner or Admin approves it, calls
  needing it answer `403 insufficient_scope` (see
  [Scopes and approval](how-a-plugin-works.md#scopes-and-approval)).

Some things no scope allows, so no token and no plugin can do them: managing plugins, inviting
people, changing roles, deactivating someone and changing the organization's settings.

## When the sign-in is refused

- `401 invalid_token`: the token is mistyped, made up, expired or revoked.
- `403 insufficient_scope`: the token works but lacks the scope this endpoint needs; the `detail`
  names it.
- `403 not_for_access_tokens`: a step only the web app takes in a browser.
- `403 not_for_plugins`: a plugin (its token or its section) called where a plugin may never call.
