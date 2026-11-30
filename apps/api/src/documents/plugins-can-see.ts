import { sql } from 'drizzle-orm';
import { documents, folders } from '../database/schema/index.js';

/**
 * Whether plugins can see a document (ADR 0061, ADR 0111), for a query over `documents`: it is not
 * limited and no folder it sits in, up to the top, is limited.
 */
export const pluginsCanSee = sql<boolean>`(not ${documents.limited} and not exists (
  with recursive up (id, parent_id, limited) as (
    select f.id, f.parent_id, f.limited from ${folders} f where f.id = ${documents.folderId}
    union all
    select f.id, f.parent_id, f.limited from ${folders} f join up on f.id = up.parent_id
  )
  select 1 from up where up.limited))`;
