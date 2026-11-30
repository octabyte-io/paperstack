# Tests reuse loaded modules, and the check container runs tasks by Docker's memory

`pnpm check` took about 45 minutes on a 4-CPU Linux computer, and longer on a Mac, where its container ran one task at a time (ADR 0157). Most of it was the api tests: Vitest loaded the api's modules again for every one of its 435 test files, about a third of the run. Now the api, the AI plugin and the Plugin SDK run their tests with `isolate: false`: each Vitest worker loads the modules once and runs its test files one after another in that one module graph. On the same computer the api tests went from about 30 to 18 minutes, the AI plugin's from 204 to 142 seconds, all passing. Their test files share nothing but code: each api test file has its own database, folders and queue prefix, and none of the three mocks a module. On GitHub Actions (`CI=true`) the api tests keep isolating each file: there, on 4-CPU runners split into shards, the hidden walk got flood-limit refusals and the backup lock test saw a file not yet deleted in shared workers, while both pass on their own and in the same shards on a laptop; a shard there takes a few minutes either way.

On a Mac, the check container now runs one turbo task per 4 GiB of the memory Docker has, at most one per 2 of its CPUs (each task runs 2 Vitest workers), and at least one: two at once with Docker Desktop's usual 8 GB, more when Docker is given more.

## Considered Options

- **`isolate: false` everywhere**: the web app's and the OCR plugin's tests mock modules and change globals; with it, 268 web tests and 22 OCR tests failed.
- **Raise the container's tasks to a fixed number**: on a Docker with less memory the run would fail the way it did before ADR 0157.

## Consequences

- A test file in the api, the AI plugin or the SDK must leave nothing behind for the next file in the same worker: no `vi.mock`, no changed global or environment variable left in place, no module-level state it relies on being fresh. A package that needs those keeps the default isolation.
- `pnpm check` on a Mac is faster with more memory for Docker (Docker Desktop → Settings → Resources).
