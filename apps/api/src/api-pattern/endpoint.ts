import { applyDecorators, SetMetadata } from '@nestjs/common';
import type { Reflector } from '@nestjs/core';
import { ApiExtension, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { ApiArea } from './api-areas.js';

/** How an endpoint is named, described and grouped in the API docs. */
export interface EndpointDocs {
  /**
   * The stable operation id, verb then noun in camelCase (`listDocuments`, `moveDocumentToTrash`),
   * written by hand and never made from class or method names. Client tools name their methods
   * after it, so changing a public one after a release is a breaking change.
   */
  id: string;
  /** A short phrase, verb first, in sentence case and with no full stop ("List documents"). */
  summary: string;
  /** What the endpoint does, in full. Written here instead of a code comment on the handler. */
  description: string;
  /** The one area of the API docs a public endpoint is listed under; an internal one has none. */
  area?: ApiArea;
  /**
   * Set when the endpoint is deprecated (ADR 0143): it still works for all of 1.x, but `use`
   * names its replacement, and `since` the release it was deprecated in (`1.3`). The API docs
   * mark it `deprecated: true`, shown as a "Deprecated" badge, with this first in its description;
   * the mark itself goes in `x-deprecated`, so the api client marks its method `@deprecated`.
   */
  deprecated?: { use: string; since: string };
  /**
   * Experimental (see the ADR on experimental parts being reached only on purpose): the public file marks it
   * `x-experimental: true` and the API docs show an "Experimental" badge, and `pnpm breaking-changes` leaves it
   * out of the comparison, as it may change or go in a minor release (never a patch). Its path never moves:
   * when it graduates, only this mark goes.
   */
  experimental?: true;
}

/** The line an experimental endpoint's description ends with. */
const experimentalLine = 'Experimental: it may change or go away in a minor PaperStack release.';

/** An experimental endpoint's marks: `x-experimental`, and the "Experimental" badge the API docs show. */
const experimentalMarks = () => [
  ApiExtension('x-experimental', true),
  ApiExtension('x-badges', [{ name: 'Experimental', position: 'before' }]),
];

const endpointIdKey = 'paperstack:endpoint-id';

/** Names, describes and groups an endpoint in the API docs. */
export function Endpoint({
  id,
  summary,
  description,
  area,
  deprecated,
  experimental,
}: EndpointDocs): MethodDecorator {
  const named = [
    ApiOperation({
      operationId: id,
      summary,
      ...(deprecated ? { deprecated: true } : {}),
      description: [
        ...(deprecated
          ? [
              `**Deprecated since PaperStack ${deprecated.since}:** use ${deprecated.use} instead. It works until PaperStack 2.0.`,
            ]
          : []),
        description,
        ...(experimental ? [experimentalLine] : []),
      ].join('\n\n'),
    }),
    SetMetadata(endpointIdKey, id),
  ];
  return applyDecorators(
    ...named,
    ...(area ? [ApiTags(area)] : []),
    // The mark itself, for the api client's generator to strike the method through.
    ...(deprecated ? [ApiExtension('x-deprecated', deprecated)] : []),
    ...(experimental ? experimentalMarks() : []),
  );
}

/** The operation id `@Endpoint()` gives `handler`, if it has one. */
export const endpointIdOf = (
  reflector: Reflector,
  handler: Parameters<Reflector['get']>[1],
): string | undefined => reflector.get<string | undefined>(endpointIdKey, handler);
