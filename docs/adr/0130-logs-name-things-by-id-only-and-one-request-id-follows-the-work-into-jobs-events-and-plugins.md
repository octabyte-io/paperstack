# Logs name things by id only, and one request id follows the work into jobs, events and plugins

Every PaperStack log line names people, documents and files by id only. Never logged: secrets, passwords, tokens, cookies, document text, search words, file names, document titles, email addresses and IP addresses. The audit log keeps the detail. The one exception is the setup code line, because reading it from the log is how the operator finishes setup. Web makes a fresh request id for every request, always replacing one a visitor sends. The api uses it, or makes one when it is missing or malformed, and returns it in a response header and in the answer to an unexpected error, where the app shows it as a reference. The id is saved with each job, each event (a new column) and each plugin job run, passed to the worker with each plugin call, and sent back by each plugin's api client on the calls it makes while running that piece of work. So searching one id shows a whole upload, from the request through thumbnails, file text, events and plugin work.

## Considered Options

- **Keep IP addresses in logs** (what fail2ban-style tools read): dropped. The flood limit and the brake already block repeated tries inside the app, and the audit log keeps the address for people who need it.
- **Enforce the rule on plugin lines too**: not possible. Redaction only works on field names, never on text inside a message, so core can't tell a file name from any other words. Core enforces what it can (secrets shown as `[secret]`, each line tagged with the plugin and its work's ids, overlong lines cut). The rest is a written rule for plugin authors, which our official plugins follow and are tested for.

## Consequences

- Sweeps, catch-ups and timers have no request id. A version job that is already queued keeps the first request's id.
- Tests plant marker values (password, token, cookie, email, file name, document text, search word) in the main flows and fail if any marker appears in any log line.
