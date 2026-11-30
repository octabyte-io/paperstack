# Security policy

## Reporting a security problem

Please report it in private, never in a public issue, pull request or discussion.

On this repository's **Security** tab, choose **Report a vulnerability**. Only the maintainers see
what you send. Say which version you run, what someone could do with the problem, and the steps that
show it. Leave out real passwords, keys and documents.

We answer there, work on a fix with you, and credit you when it is published, unless you would rather
not be named.

## Which versions get fixes

The newest release. A fix ships as a new release, so [upgrade](docs/guide/server/upgrading.md) to get it.

## What counts

Anything that lets someone see, change or delete what they shouldn't: a document or folder they have
no access to, another person's session or tokens, a plugin reaching past the scopes it was given, or
a secret that leaks. What PaperStack protects is on the Server guide's
[Security](docs/guide/server/security.md#what-paperstack-protects) page, and the weaknesses kept on
purpose are under [Known trade-offs](docs/security-checks.md#known-trade-offs).
