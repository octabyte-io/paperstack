import 'reflect-metadata';
import { writeFileSync } from 'node:fs';
import { eventOfActivity } from '../events/activity-events.js';
import { eventCatalogueFile } from '../events/event-catalogue-file.js';
import { eventCatalogue } from '../events/event-shapes.js';
import { createOpenApiDocuments } from './openapi-document.js';

// Runs from the compiled build (`dist/`): under tsx request bodies silently vanish from the document.
const { fullDocument, publicDocument } = await createOpenApiDocuments();
const write = (name: string, document: object) => {
  writeFileSync(
    new URL(`../../${name}`, import.meta.url),
    `${JSON.stringify(document, null, 2)}\n`,
  );
};
// The full document: web's types are made from it.
write('openapi.json', fullDocument);
// The public document (no internal endpoints): what tools and the API docs read.
write('openapi.public.json', publicDocument);
// The event catalogue: what the release check compares with the last release's.
write('event-catalogue.json', eventCatalogueFile(eventCatalogue, eventOfActivity));
