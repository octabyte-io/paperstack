// The in-memory PaperStack's front door on its own: a call with no answer fails loudly, through the
// real api-client, rather than with a made-up answer.
import { PaperStack, PaperStackError } from '@octabyte-io/paperstack-api-client';
import { describe, expect, it } from 'vitest';

import { address } from '../plugin-under-test.js';
import { fetchFor } from './server.js';
import { World } from './world.js';

describe('a call the test environment can’t answer', () => {
  it('fails with 501 not_supported_in_test_environment, naming the call', async () => {
    const world = new World();
    const owner = world.addPerson('Omar Ali', 'owner');
    const ps = new PaperStack({
      url: address,
      token: 'person-token',
      fetch: fetchFor(world, { kind: 'person', ...owner }, undefined, {}),
    });

    const refused = await ps.fields.list().catch((error: unknown) => error);

    expect(refused).toBeInstanceOf(PaperStackError);
    expect(refused).toMatchObject({ status: 501, code: 'not_supported_in_test_environment' });
    expect((refused as PaperStackError).detail).toContain('listFields (GET /api/v1/fields)');
    expect((refused as PaperStackError).detail).toContain('report it');
  });
});
