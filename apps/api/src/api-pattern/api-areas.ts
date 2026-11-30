/**
 * The areas the API docs group public endpoints into, in the order the docs list them, each with
 * the one or two sentences shown under its heading. Every public endpoint names exactly one of them
 * with `@Endpoint()`. A later Events section goes after these, not among them.
 */
export const apiAreas = [
  {
    name: 'Me',
    description:
      'Who is calling: the user, their membership and role, their organization, and what they may do.',
  },
  {
    name: 'Documents',
    description:
      "The organization's documents: list, upload, edit, tag, fill in fields, download and preview them. Also the upload limits and the duplicate check to run before an upload.",
  },
  {
    name: 'Versions',
    description:
      "A document keeps every file it ever had as a numbered version. Add a new one, list, download, preview or restore an older one, and fetch a version's thumbnail.",
  },
  {
    name: 'Search',
    description:
      'Find documents by the words in their title, file name, description and file text, and by key words such as `tag:paid`.',
  },
  {
    name: 'Folders',
    description:
      'The folder tree documents are filed in: list, make, rename, move and delete folders.',
  },
  {
    name: 'Tags',
    description:
      "The organization's shared tags, which label documents: list, create, rename, recolor and delete them.",
  },
  {
    name: 'Fields',
    description:
      'Custom fields a document can fill in, such as a date, an amount or a choice from a list of options, and those options.',
  },
  {
    name: 'Access',
    description:
      'Who may see and change a folder or a document: limit it to named people and set the level each one has.',
  },
  {
    name: 'Trash',
    description:
      'Documents moved to the trash, kept there until they are restored or deleted for good.',
  },
  {
    name: 'Team',
    description:
      "The organization's people: the users' names, their memberships with their roles, and the open invites.",
  },
  {
    name: 'Audit log',
    description:
      'Every change, sign-in and download in the organization, recorded as it happens and kept for good.',
  },
  {
    name: 'Exports',
    description:
      'Take documents out of PaperStack as one ZIP: start an export, follow it while the server builds it, and download it. Only the person who started an export can see or download it.',
  },
  {
    name: 'Organization',
    description: 'The organization itself, such as its logo.',
  },
] as const satisfies readonly { name: string; description: string }[];

/** The name of one of the API docs' areas. */
export type ApiArea = (typeof apiAreas)[number]['name'];
