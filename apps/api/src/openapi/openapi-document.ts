import { randomBytes } from 'node:crypto';
import {
  ApplicationConfig,
  DiscoveryService,
  MetadataScanner,
  ModulesContainer,
  NestFactory,
  Reflector,
} from '@nestjs/core';
import type { DynamicModule, Type } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import {
  DocumentBuilder,
  type OpenAPIObject,
  type StandardSchemaConverter,
  SwaggerModule,
} from '@nestjs/swagger';
import { apiAreas } from '../api-pattern/api-areas.js';
import { internalReasonOf } from '../api-pattern/internal-endpoint.js';
import { Problem, problemContent } from '../api-pattern/problem.js';
import { RouteList } from '../api-pattern/routes.js';
import { AppModule } from '../app.module.js';
import { configureApi } from '../start-api.js';
import { eventOfActivity } from '../events/activity-events.js';
import { eventCatalogueFile } from '../events/event-catalogue-file.js';
import { eventCatalogue } from '../events/event-shapes.js';
import { SecretsKey } from '../secrets/secrets.js';
import { defaultAllowedTypes } from '../uploads/known-types.js';
import { accessLineOf, declareAccessLines } from './access-lines.js';
import { apiGuide } from './api-guide.js';
import { methods } from './document-routes.js';
import { declareEventWebhooks } from './event-webhooks.js';
import { declareAccessToken, publicPartOf } from './public-openapi-document.js';
import { undocumentedEndpoints } from './undocumented-endpoints.js';

/** The methods the CSRF check (`src/csrf/`) looks at; any of them may get `403 csrf_rejected`. */
const changingMethods: ReadonlySet<string> = new Set(['put', 'post', 'delete', 'patch']);

/** A Zod schema's JSON Schema converters, as Standard JSON Schema hands them out. */
interface JsonSchemaSource {
  '~standard'?: {
    jsonSchema?: Partial<
      Record<'input' | 'output', (options: { target: 'draft-2020-12' }) => JsonSchema>
    >;
  };
}

interface JsonSchema {
  $schema?: string;
  $defs?: Record<string, object>;
}

/**
 * Converts a Zod schema for OpenAPI 3.1, whose schemas are JSON Schema draft 2020-12 (a nullable
 * field is a type union such as `["string", "null"]`). Nest's own conversion targets OpenAPI 3.0,
 * so the document builder takes this one instead. The named schemas it carries (such as `Tag`)
 * become components; Nest points their references at the document's components.
 */
const convertFor31: StandardSchemaConverter = (schema, { schemaType }) => {
  const converter = (schema as JsonSchemaSource)['~standard']?.jsonSchema?.[schemaType];
  if (!converter) return undefined;
  const { $defs, ...converted } = converter({ target: 'draft-2020-12' });
  delete converted.$schema;
  return { schema: converted, components: $defs };
};

/**
 * The problem schema as an OpenAPI component, converted from the same Zod schema the filter uses,
 * with the named schemas it carries (such as `Tag`) pointed at the document's components.
 */
function problemComponents(): Record<string, object> {
  const converted = Problem['~standard'].jsonSchema.output({ target: 'draft-2020-12' });
  return JSON.parse(
    JSON.stringify(converted.$defs ?? {}).replaceAll('"#/$defs/', '"#/components/schemas/'),
  ) as Record<string, object>;
}

/**
 * Declares the problem-details answer as every operation's default response, and the CSRF check's
 * `403` on every changing one (next to a role refusal `@Needs()` declared).
 */
function declareProblemEverywhere(document: OpenAPIObject): void {
  document.components = {
    ...document.components,
    schemas: { ...document.components?.schemas, ...problemComponents() },
  };
  for (const path of Object.values(document.paths)) {
    for (const method of methods) {
      const operation = path[method];
      if (!operation) continue;
      operation.responses.default = { description: 'Problem details', content: problemContent };
      if (changingMethods.has(method)) {
        // A role refusal (`@Needs()`) or the endpoint's own 403 may already be declared here: they
        // share the one 403.
        const refusal = (operation.responses['403'] as { description?: string } | undefined)
          ?.description;
        operation.responses['403'] = {
          description: refusal
            ? `${refusal}, or cross-site request refused (csrf_rejected)`
            : 'Cross-site request refused (csrf_rejected)',
          content: problemContent,
        };
      }
    }
  }
}

/**
 * What the route labels say: the routes carrying the internal marker (`@InternalEndpoint()`), and
 * each public route's token scope and roles line. Preview mode never constructs providers, so the
 * route walk is put together here from the parts Nest itself holds.
 */
function routeLabelsOf(app: NestExpressApplication): {
  internalRoutes: Set<string>;
  accessLines: Map<string, string>;
} {
  const reflector = new Reflector();
  const routes = new RouteList(
    new DiscoveryService(app.get(ModulesContainer)),
    new MetadataScanner(),
    reflector,
    app.get(ApplicationConfig),
  ).all();
  const internalRoutes = new Set<string>();
  const accessLines = new Map<string, string>();
  for (const { route, targets } of routes) {
    if (internalReasonOf(reflector, targets) !== undefined) {
      internalRoutes.add(route);
      continue;
    }
    const line = accessLineOf(reflector, targets);
    if (line) accessLines.set(route, line);
  }
  return { internalRoutes, accessLines };
}

/** The api's root module, with settings that never connect to anything (preview mode). */
const previewModule = () =>
  AppModule.register({
    DATABASE_URL: 'postgres://preview.invalid/preview',
    REDIS_URL: 'redis://preview.invalid:6379',
    PORT: 0,
    PLUGINS_PATH: 'preview-plugins',
    localDoorSocket: 'preview.sock',
    storage: { provider: 'local', localPath: 'preview-files' },
    UPLOAD_MAX_SIZE_MB: 100,
    UPLOAD_ALLOWED_TYPES: defaultAllowedTypes,
    floodLimits: { general: 0, uploads: 0, search: 0, signedOut: 0 },
    LOG_LEVEL: 'info',
    // Preview mode locks nothing, so a throwaway key of its own will do.
    secretsKeys: { current: new SecretsKey(randomBytes(32).toString('hex')), previous: [] },
  });

/**
 * Builds the api's two OpenAPI documents from its controllers and Zod schemas: the full one, which
 * web's types are made from, and the public one (the full one minus internal endpoints), which is
 * what tools read. Each public endpoint's description ends with the token scope and roles it
 * needs, worked out from its labels (see `accessLineOf`). Every event name and version is listed
 * under `webhooks` (see `declareEventWebhooks`). Runs the app in Nest's preview mode, so nothing is connected or started and no
 * database is needed.
 *
 * Fails, naming each route, when an endpoint isn't properly named in the API docs (see
 * `undocumentedEndpoints`), so a new one can't ship undocumented. Only this build checks it, never
 * the api's start, so a docs mistake can't take an install down. Tests pass a small `root` module.
 */
export async function createOpenApiDocuments(
  root: DynamicModule | Type = previewModule(),
): Promise<{
  fullDocument: OpenAPIObject;
  publicDocument: OpenAPIObject;
}> {
  const app = await NestFactory.create<NestExpressApplication>(root, {
    preview: true,
    logger: false,
  });
  configureApi(app);
  // The api version under /api/v1, not the release version, so a release doesn't change the file.
  const builder = new DocumentBuilder()
    .setOpenAPIVersion('3.1.0')
    .setTitle('PaperStack API')
    .setDescription(apiGuide())
    .setVersion('1');
  // The areas in their fixed order; each endpoint names its own with `@Endpoint()`.
  for (const area of apiAreas) builder.addTag(area.name, area.description);
  const fullDocument = SwaggerModule.createDocument(app, builder.build(), {
    standardSchemaConverter: convertFor31,
    autoTagControllers: false,
    // No id made from class and method names: an endpoint without its own is left without one.
    operationIdFactory: () => '',
  });
  const { internalRoutes, accessLines } = routeLabelsOf(app);
  await app.close();
  const faults = undocumentedEndpoints(fullDocument, internalRoutes);
  if (faults.length > 0) {
    throw new Error(
      `Endpoints not properly named in the API docs (give each one \`@Endpoint()\`):\n${faults.map((fault) => `- ${fault}`).join('\n')}`,
    );
  }
  declareAccessLines(fullDocument, accessLines);
  declareProblemEverywhere(fullDocument);
  declareAccessToken(fullDocument, internalRoutes);
  declareEventWebhooks(fullDocument, eventCatalogueFile(eventCatalogue, eventOfActivity));
  return { fullDocument, publicDocument: publicPartOf(fullDocument, internalRoutes) };
}
