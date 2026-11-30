# A field filter is one repeated parameter per condition

The documents list filters by field values with one repeated query parameter per condition, `?field=<fieldId>:<condition>:<value>`, beside `?tag=` and `?folder=`, and the web's page address carries exactly the same parameters so a filter can be bookmarked and shared. Fields are named by id, not by name, so a rename never breaks a link. The condition words are `is`, `contains`, `lt`, `gt`, `between`, `on`, `before`, `after`, `any`, `all`, `empty` and `filled`; several values are separated by commas (`any:<optionId>,<optionId>`, `between:1000,5000`); yes/no is `is:yes` or `is:no`; dates are plain days; people are user ids or `me`, read as whoever asks; for text, everything after the second colon is the value. The REST API is public, so this shape is a contract: it reads like the tag filter, documents as a plain list of strings (Zod drives the docs), and can be typed and fixed by hand.

A filter takes at most 5 field conditions, and at most 10 tags and field conditions together. Each condition is one `EXISTS`, and the database's planning time, not its run time, grows fastest with each one (about 20 to 25 ms at 5, 90 ms at 10 with the list's joins), so the filter runs as a fenced sub-query that picks the page's ids first. The research suggested 5 in all with tags counted in, but `?tag=` already accepts 10 tags, and lowering that would break links and scripts that work today.

Date-and-time conditions take a day judged in the viewer's own time zone, which reaches the api as a separate `tz=<IANA zone>` parameter (UTC when left out) and never goes into the page address: a shared link means each reader's own day, as the details panel shows each reader their own time.

## Considered Options

- **The field id as the parameter name** (`?f.<fieldId>=contains:acme`): reads well, but open-ended parameter names can't be described in the generated API docs.
- **One encoded parameter** (`?filter=<blob>`): one place for everything, but neither readable nor editable by hand.
- **The web turning a day into exact times**: no time zone in the api, but the times would sit in the address, so a shared link would mean the sender's day.
- **5 conditions in all, tags counted in**: the tightest planning time, but breaks today's 10-tag links.

## Consequences

- The v0.6 search syntax (`customer:acme`) comes as a separate free-text `q` naming fields by name and turned into these same conditions, so it adds to this shape without breaking it (see the ADR on search words being read by the api into plain conditions).
- Bad ids are answered by kind and all at once (`404 field_not_found` with `fieldIds`, `option_not_found` with `optionIds`, `user_not_found` with `userIds`), so the web can drop just those parts, say so, and ask again, as it does for tags. Every other mistake is a `400` on `field`.
- Filters stay out of the cursor (see the ADR on lists paging with a cursor).
