# Getting started

The API lives on your own PaperStack install: its address is your install's address plus `/api/v1`. On an install at `https://paperstack.example.com`, the documents are at `https://paperstack.example.com/api/v1/documents`.

A script calls the API with an access token. Make one on the **Access tokens** page in PaperStack: give it a name, pick its scopes and when it expires, and copy it right away, because it is shown only once. The token acts as you, in the organization you made it in, and can never do more than you may do there.

Then make a first call, asking whose token it is:

```sh
curl https://paperstack.example.com/api/v1/me \
  -H "Authorization: Bearer pst_…"
```

The answer names you, your role and your organization. After this guide come the endpoints a token may call, grouped by area.
