# Users join organizations through memberships

A user row holds only the person (name, email, password hash); a separate membership row links a user to an organization and carries their role. Self-Hosted always has exactly one organization, so a role column on the user would work today, but PaperStack Cloud will let one person work in several organizations with one sign-in, and splitting users from memberships after Cloud holds real data would be a painful migration. Email is therefore unique across the whole install (compared in lowercase), and each user has at most one membership per organization.

## Considered Options

- **Organization and role on the user row**: simplest for one organization, but in Cloud the same person would need a separate account per organization.

## Consequences

- Every table owned by an organization (memberships now; documents, tags, folders and audit logs later) carries a required `organization_id`, so Cloud isolation is a filter, not a rewrite. Row-Level Security waits for a Cloud-only module.
- Login finds the user by email first, then the organization through their membership.
