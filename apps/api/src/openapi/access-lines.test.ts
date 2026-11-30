import { Controller, Get, Module, Post, type Type } from '@nestjs/common';
import type { OpenAPIObject } from '@nestjs/swagger';
import { describe, expect, it } from 'vitest';
import { Endpoint } from '../api-pattern/endpoint.js';
import { actions, AnyRole, Needs } from '../roles/actions.js';
import { scopes } from '../roles/scopes.js';
import { createOpenApiDocuments } from './openapi-document.js';
import { methods } from './document-routes.js';

/** The last paragraph of each public operation's description, by `METHOD /path`. */
function lastLines(document: OpenAPIObject): Map<string, string> {
  const lines = new Map<string, string>();
  for (const [path, item] of Object.entries(document.paths)) {
    for (const method of methods) {
      const operation = item[method];
      if (!operation) continue;
      lines.set(
        `${method.toUpperCase()} ${path}`,
        operation.description?.split('\n\n').at(-1) ?? '',
      );
    }
  }
  return lines;
}

/** Where `GET /me` lists the actions the caller may take. */
interface MeAnswer {
  content: {
    'application/json': { schema: { properties: { can: { items: { enum?: string[] } } } } };
  };
}

const roleList = /^(Owner|Admin|Member|Viewer)(, (Owner|Admin|Member|Viewer))*$/;

describe('the token scope and roles line', () => {
  it('ends every public operation, naming a real scope and the roles allowed', async () => {
    const { publicDocument } = await createOpenApiDocuments();
    const lines = lastLines(publicDocument);

    expect(lines.size).toBeGreaterThan(40);
    for (const [route, line] of lines) {
      const scoped = /^Token scope: `([a-z]+:[a-z]+)`\. Roles: (.+)\.$/.exec(line);
      if (scoped) {
        expect(scopes, route).toContain(scoped[1]);
        expect(scoped[2], route).toMatch(roleList);
      } else {
        expect(
          [
            'Token scope: any token, no scope needed. Roles: any.',
            'Token scope: none needed, no sign-in. Roles: anyone.',
          ],
          route,
        ).toContain(line);
      }
    }
  });

  it("works out the scope and roles from the endpoint's label", async () => {
    const lines = lastLines((await createOpenApiDocuments()).publicDocument);

    expect(lines.get('GET /api/v1/documents')).toBe(
      'Token scope: `documents:read`. Roles: Owner, Admin, Member, Viewer.',
    );
    expect(lines.get('POST /api/v1/tags')).toBe(
      'Token scope: `tags:write`. Roles: Owner, Admin, Member.',
    );
    expect(lines.get('DELETE /api/v1/trash')).toBe(
      'Token scope: `trash:delete`. Roles: Owner, Admin.',
    );
    expect(lines.get('GET /api/v1/me')).toBe(
      'Token scope: any token, no scope needed. Roles: any.',
    );
  });

  // The `can` list of `GET /me` names actions on purpose, as data a client checks against; it is the
  // only place they belong. Everything else in the public document (summaries, descriptions, the
  // guide in `info.description`, schemas) speaks in scopes and roles.
  it('never shows an internal action name anywhere else in the public document', async () => {
    const { publicDocument } = await createOpenApiDocuments();
    const me = publicDocument.paths['/api/v1/me']?.get?.responses['200'] as MeAnswer | undefined;
    const can = me?.content['application/json'].schema.properties.can.items ?? {};
    expect(can.enum).toEqual(expect.arrayContaining([...actions]));
    delete can.enum;

    const text = JSON.stringify(publicDocument);

    for (const action of actions) expect(text).not.toContain(action);
  });

  it('is added to a new public endpoint without extra steps', async () => {
    @Controller('v1/things')
    class Things {
      @Get()
      @Needs('team.view')
      @Endpoint({ id: 'listThings', summary: 'List things', description: 'Lists.', area: 'Team' })
      list() {
        return [];
      }

      @Post()
      @AnyRole()
      @Endpoint({ id: 'makeThing', summary: 'Make a thing', description: 'Makes.', area: 'Team' })
      make() {
        return null;
      }
    }
    @Module({ controllers: [Things] })
    class TestModule {}

    const { publicDocument } = await createOpenApiDocuments(TestModule as Type);

    expect(publicDocument.paths['/api/v1/things']?.get?.description).toBe(
      'Lists.\n\nToken scope: `team:read`. Roles: Owner, Admin.',
    );
    expect(publicDocument.paths['/api/v1/things']?.post?.description).toBe(
      'Makes.\n\nToken scope: any token, no scope needed. Roles: any.',
    );
  });
});
