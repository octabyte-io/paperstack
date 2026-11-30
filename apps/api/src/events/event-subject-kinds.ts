// What kinds of thing an event can happen to (see the ADR on what an event's data holds): its own
// list, apart from the audit log's subject kinds. People events point at the membership, never at
// the user the audit entry names, and access tokens send no events.

export const eventSubjectKinds = [
  'document',
  'folder',
  'tag',
  'field',
  'option',
  'invite',
  'membership',
  'organization',
  'plugin',
] as const;

export type EventSubjectKind = (typeof eventSubjectKinds)[number];
