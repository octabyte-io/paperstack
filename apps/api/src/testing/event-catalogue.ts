import { Ajv2020 } from 'ajv/dist/2020.js';
import addFormats from 'ajv-formats';
import type { EventCatalogueFile } from '../events/event-catalogue-file.js';

/**
 * Whether `event` passes the published JSON Schema of `name` at `version` in a catalogue `file`,
 * checked by a JSON Schema validator as a reader of the file would.
 */
export function publishedSchemaAccepts(
  file: EventCatalogueFile,
  name: string,
  version: number,
  event: unknown,
): boolean {
  const entry = file.events.find((each) => each.name === name && each.version === version);
  if (!entry) throw new Error(`The catalogue has no ${name} version ${String(version)}`);
  const ajv = new Ajv2020({ strict: false });
  addFormats.default(ajv);
  return ajv.validate({ ...entry.schema, $defs: file.$defs }, event);
}
