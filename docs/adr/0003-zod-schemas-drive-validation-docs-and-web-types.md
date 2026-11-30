# Zod schemas drive validation, API docs and web types; errors are problem details

Every api endpoint declares its request and response shapes as Zod 4 schemas, kept in `apps/api`. NestJS 12's built-in Standard Schema support uses them to check input (one global `StandardSchemaValidationPipe`; strict objects, so unknown fields are rejected) and to filter output (the schema serializer strips anything not in the response schema, a guard against leaking fields like password hashes). `@nestjs/swagger` turns the same schemas into the OpenAPI document. So one source describes what the api accepts, what it returns, and what the docs say.

The api build writes the document to `apps/api/openapi.json` (and the public one without internal endpoints to `apps/api/openapi.public.json`) from compiled code in Nest's preview mode, so no database is needed. openapi-typescript turns it into `apps/web/src/lib/api/schema.gen.d.ts`, and web calls the api through openapi-fetch. Both generated files are committed. `pnpm api:types` regenerates them, and `pnpm check` regenerates them and fails if they changed. Lint, the duplicate-code check and the 500-line rule skip generated files.

Every error is an RFC 9457 problem-details body (`application/problem+json`) made by one global exception filter: `type`, `title`, `status`, `detail`, plus a stable `code` (e.g. `setup_already_done`). Bad input is `400` with `code: "validation_failed"` and an `errors` list of `{ field, message }`, where `field` is the dotted input name (`email`, `address.city`). Messages are short human-friendly English that web may show as-is, or replace with its own text for a known `code`. Unexpected failures are `500` with `code: "internal_error"` and a generic message; the details go only to the api log. The problem schema is declared on every route, so web's error types are as exact as its success types.

## Considered Options

- **class-validator + class-transformer**: the style most NestJS tutorials show, but class-transformer has had no release since 2021, neither ships ESM, and OpenAPI needs extra `@ApiProperty` annotations or a compiler plugin.
- **nestjs-zod**: does not support Nest 12, and Nest 12 now does natively what it added.
- **Valibot / ArkType**: Valibot needs a converter; ArkType cannot produce OpenAPI 3.0 schemas without hand-written code.
- **A shared schema package that web also imports**: packages the api uses need their own build step, and the generated types already keep web in sync. Web gives early hints with plain HTML rules (`required`, `type=email`, `minlength`); the api stays the judge. This holds for the password rules too: the full rulebook (common-password blocklist included) runs only in the api, and the form shows its per-field messages, so no blocklist is shipped to the browser.
- **orval or hey-api** for client generation: both generate a function per endpoint, a lot of code for Knip, jscpd and the line limit; hey-api is still pre-1.0. openapi-typescript officially lists TypeScript 5, so its peer warning under TypeScript 6 is silenced on purpose.
- **Generating types on every build instead of committing them**: hides API changes from review, and a fresh clone could not type-check web without building the api first.
- **NestJS's default error body** (`{ statusCode, message, error }`): validation errors arrive as `"field: message"` strings that web would have to parse.

## Consequences

- Each new endpoint is: Zod schemas, `@Body({ schema })` / `@Param`, response and error declarations, then `pnpm api:types`.
- The emit script must run from compiled output: under tsx the request bodies silently vanish from the document.
- The api serves the built `openapi.json` and a docs page (see the ADR on API docs being open and serving the release-built document).
- One narrow exception to "no shared schema package": the link rule (which addresses a link field takes, and the full address saved for them) lives in `@paperstack/link-rule`, built to `dist/`, because the web's message while typing and the api's judgement must never disagree. The preview rule (which stored types can be previewed) lives in `@paperstack/preview-rule` the same way, so the web never offers a Preview the api refuses. Request and response shapes stay in the api.
