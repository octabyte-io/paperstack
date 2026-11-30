import { z } from 'zod';
import type { Document } from './document-list';
import { folderLevels } from './levels';
import { type TagColor, tagColorNames } from './tag-colors';

/** A user a document names, as the api answers it. */
const UserRef = z.object({ id: z.string(), name: z.string(), deactivated: z.boolean() });

const TagRef = z.object({
  id: z.string(),
  name: z.string(),
  color: z.enum(tagColorNames as [TagColor, ...TagColor[]]),
});

/** A document as the api answers it (a kept upload, a restore, a read), checked like problems are. */
const DocumentAnswer: z.ZodType<Document> = z.looseObject({
  id: z.string(),
  title: z.string(),
  fileName: z.string(),
  description: z.string(),
  mimeType: z.string(),
  sizeBytes: z.number(),
  versionNumber: z.number(),
  versionId: z.string(),
  thumbnailUrl: z.string().nullable(),
  thumbnailPending: z.boolean(),
  createdAt: z.string(),
  createdBy: UserRef,
  updatedAt: z.string(),
  updatedBy: UserRef,
  tags: z.array(TagRef),
  folder: z.object({ id: z.string(), name: z.string() }).nullable(),
  values: z.array(z.object({ fieldId: z.string(), value: z.string() })),
  level: z.enum(folderLevels),
  limited: z.boolean(),
  pluginsCanSee: z.boolean(),
});

/** The document an api answer's `body` holds, or none when it isn't one. */
export const documentIn = (body: unknown): Document | undefined =>
  DocumentAnswer.safeParse(body).data;
