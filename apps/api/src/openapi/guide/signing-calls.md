# Signing calls with a token

Send the token in the `Authorization` header of every call:

```sh
curl https://paperstack.example.com/api/v1/documents \
  -H "Authorization: Bearer pst_…"
```

Send it only in this header, never in the address (not as `?token=…`): addresses end up in logs and browser history.

A script needs no cookie and no CSRF step. The cross-site check still looks at every call that changes something, but it refuses only what a browser marks as sent from another website, and a script's calls carry no such mark.

When a token is refused, the answer's `code` says why:

- `401 invalid_token`: the token isn't valid. It is mistyped, made up, expired or revoked. Make a new one.
- `403 insufficient_scope`: the token works but lacks the scope this endpoint needs; the `detail` names it. Make a token with that scope.
- `403 not_for_access_tokens`: this is a step only the web app takes in a browser, such as signing in. No token can call it, whatever its scopes.
- `403 not_for_plugins`: a plugin's token was sent where a plugin may never call: a browser-only step, or an endpoint about the person calling, such as `GET /me`. Each such endpoint says so.

Each endpoint says which scope it needs. A token holds one or more of these scopes:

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

Every scope ending in `:write`, and `trash:delete`, also allows what `documents:read` does. A scope never adds to your role: a Viewer's token can't upload, whatever its scopes.
