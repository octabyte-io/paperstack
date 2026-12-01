import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { RawAnswer } from '../testing/folder-access.js';
import { bearer } from '../testing/access-tokens.js';
import { addHrPeople, type HrPeople } from '../testing/hidden-hr.js';
import {
  buildHiddenWorld,
  type HiddenWorld,
  hrMarks,
  worldState,
} from '../testing/hidden-world.js';
import {
  type Call,
  type Check,
  type LikeMissing,
  type LikeMissingForPlugins,
  type NotAllowed,
  type Trimmed,
  type TrimmedForPlugins,
  type Who,
} from '../testing/hidden-walk.js';
import { addPluginToken } from '../testing/plugin-tokens.js';
import { routeList } from '../testing/route-list.js';
import { multipart, startUploadHarness } from '../testing/upload-harness.js';

const unknownId = '01900000-0000-7000-8000-000000000000';

/** A 2xx answer as `success`, anything else as its status. */
const outcomeOf = (status: number) => (status < 300 ? 'success' : status);

/** An Express route as the running api holds it. */
interface RouterLayer {
  route?: { path: string; methods: Record<string, boolean> };
}

/** Each check of the walk with its route, for `it.each`, as `[route, check]`. */
function checksOf<T extends Check>(outcome: T['outcome']): [string, T][] {
  return Object.entries(routeList).flatMap(([route, { hidden }]) =>
    hidden
      .filter((check): check is T => check.outcome === outcome)
      .map((check): [string, T] => [route, check]),
  );
}

// "HR" is limited to Sara and holds "Payroll"; "Sales" is open; "Contracts" is open too, but its
// "Salary agreement" (and a trashed copy) is limited to Sara. Ali, a Member, is outside HR and off
// the limited documents' lists. A plugin holding every scope sees just what Ali does (ADR 0061),
// with no role or level in its way.
describe('the hidden walk: every signed-in route, as Ali outside HR, a plugin, and people who see it', () => {
  let harness: Awaited<ReturnType<typeof startUploadHarness>>;
  let people: HrPeople;
  let world: HiddenWorld;
  /** The plugin's token, made again with each world, which starts with no plugins. */
  let pluginToken: string;

  /** Builds the hidden world afresh, with the plugin installed and turned on in it. */
  async function build(): Promise<void> {
    world = await buildHiddenWorld(harness, people.sara.userId);
    pluginToken = await addPluginToken(harness);
  }

  beforeAll(async () => {
    // The walk sends well over a thousand requests as the same people and plugin, more than a minute's
    // flood limit on a fast computer; it checks access, not the flood limit, so the limit is off.
    harness = await startUploadHarness({ env: { RATE_LIMIT_PER_MINUTE: '0' } });
    people = await addHrPeople(harness);
    await build();
  });

  afterAll(async () => {
    await harness.stop();
  });

  /** Sends `call` as `who`. */
  async function send(who: Who, call: Call): Promise<RawAnswer> {
    const caller = who === 'plugin' ? bearer(pluginToken) : { cookie: people.cookies[who] };
    const { body, contentType } =
      call.parts !== undefined
        ? multipart(call.parts)
        : call.body !== undefined
          ? { body: JSON.stringify(call.body), contentType: 'application/json' }
          : { body: undefined, contentType: undefined };
    const response = await fetch(`${harness.url}${call.path}`, {
      method: call.method,
      headers: {
        ...caller,
        ...(contentType === undefined ? {} : { 'content-type': contentType }),
      },
      body,
    });
    return { status: response.status, text: await response.text() };
  }

  /**
   * Ali's (or `who`'s) answers for each hidden target, with the target's id put back as the
   * unknown id.
   */
  async function aliAnswers(
    check: LikeMissing | LikeMissingForPlugins,
    who: 'ali' | 'plugin' = 'ali',
  ) {
    const missing = await send(who, check.ask(world, unknownId));
    const hidden: RawAnswer[] = [];
    for (const id of check.hidden(world)) {
      const answer = await send(who, check.ask(world, id));
      // A bulk change names the ids it didn't find: the hidden one's in place of the missing one.
      hidden.push({ ...answer, text: answer.text.replaceAll(id, unknownId) });
    }
    return { missing, hidden };
  }

  /**
   * Sara's and Ada's answers for `check`, as `success` or the status: Sara aims it at the first
   * hidden id and Ada at the last, so a write of Sara's leaves Ada's target as it was.
   */
  async function othersAnswers(check: LikeMissing) {
    const targets = check.hidden(world);
    const answers: Record<string, number | 'success'> = {};
    for (const [who, target] of [
      ['sara', targets[0]],
      ['admin', targets.at(-1)],
    ] as const) {
      const answer = await send(who, check.ask(world, target ?? unknownId));
      answers[who] = outcomeOf(answer.status);
    }
    return answers;
  }

  /** What Sara and Ada should get for `check`, given Ali's answer for a missing id. */
  function othersExpected(check: LikeMissing, missing: RawAnswer) {
    const refusedByRole = (JSON.parse(missing.text) as { code?: string }).code === 'not_allowed';
    return { sara: check.sara ?? (refusedByRole ? 403 : 'success'), admin: 'success' };
  }

  it('names every signed-in route the running api answers, and nothing else', async () => {
    const express = harness.api.getHttpAdapter().getInstance() as {
      router: { stack: RouterLayer[] };
    };
    const routes = express.router.stack.flatMap(({ route }) =>
      route
        ? Object.keys(route.methods).map((method) => `${method.toUpperCase()} ${route.path}`)
        : [],
    );
    const signedIn: string[] = [];
    for (const route of routes) {
      const [method = '', path = ''] = route.split(' ');
      const response = await fetch(`${harness.url}${path.replace(/:\w+/g, unknownId)}`, { method });
      const body = (await response.json().catch(() => ({}))) as { code?: string };
      if (response.status === 401 && body.code === 'not_signed_in') signedIn.push(route);
    }

    expect(signedIn.sort()).toEqual(Object.keys(routeList).sort());
  });

  describe('reads', () => {
    const reads = checksOf<LikeMissing>('like missing').filter(([, check]) => !check.write);

    it.each(reads)('%s answers Ali about HR as about something missing', async (_, check) => {
      const { missing, hidden } = await aliAnswers(check);

      expect(missing.status).toBe(404);
      expect(hidden).toEqual(check.hidden(world).map(() => missing));
    });

    it.each(reads)('%s shows HR to Sara and to an Admin', async (_, check) => {
      const missing = await send('ali', check.ask(world, unknownId));

      expect(await othersAnswers(check)).toEqual(othersExpected(check, missing));
    });

    it.each(checksOf<Trimmed>('trimmed'))(
      '%s leaves HR out for Ali, counting only what he can see',
      async (_, check) => {
        const answer = await send('ali', check.ask(world));

        expect(hrMarks(world).filter((mark) => answer.text.includes(mark))).toEqual([]);
        expect(check.shown(JSON.parse(answer.text) as never, world)).toEqual(check.ali(world));
      },
    );

    it.each(checksOf<Trimmed>('trimmed'))(
      '%s shows HR to Sara and to an Admin',
      async (_, check) => {
        for (const who of ['sara', 'admin'] as const) {
          const answer = await send(who, check.ask(world));

          expect([who, check.shown(JSON.parse(answer.text) as never, world)]).toEqual([
            who,
            check.everyone(world),
          ]);
        }
      },
    );

    it.each(checksOf<NotAllowed>('not allowed'))(
      "%s is refused by Ali's role before any folder is looked at",
      async (route) => {
        const [method = '', path = ''] = route.split(' ');
        const answer = await send('ali', { method, path: path.replace(/:\w+/g, unknownId) });

        expect(answer.status).toBe(403);
        expect(JSON.parse(answer.text)).toMatchObject({ code: 'not_allowed' });
      },
    );
  });

  describe('writes', () => {
    const writes = checksOf<LikeMissing>('like missing').filter(([, check]) => check.write);

    it.each(writes)(
      '%s answers Ali about HR as about something missing and changes nothing, and lets Sara and an Admin change HR',
      async (_, check) => {
        await build();
        const before = await worldState(harness);
        const { missing, hidden } = await aliAnswers(check);

        expect([403, 404]).toContain(missing.status);
        expect(hidden).toEqual(check.hidden(world).map(() => missing));
        expect(await worldState(harness)).toEqual(before);
        expect(await othersAnswers(check)).toEqual(othersExpected(check, missing));
      },
    );
  });

  describe('as a plugin holding every scope', () => {
    /**
     * Whether `answer`, the plugin's for a missing id, is a refusal of the call itself, before any
     * folder or document is looked at: an internal endpoint, or one about a person.
     */
    const refusedOutright = (answer: RawAnswer) =>
      answer.status === 403 &&
      (JSON.parse(answer.text) as { code?: string }).code === 'not_for_plugins';

    it.each(checksOf<LikeMissing>('like missing').filter(([, check]) => !check.write))(
      '%s answers the plugin about HR as about something missing',
      async (_, check) => {
        const { missing, hidden } = await aliAnswers(check, 'plugin');

        expect(refusedOutright(missing) || missing.status === 404).toBe(true);
        expect(hidden).toEqual(check.hidden(world).map(() => missing));
      },
    );

    it.each(checksOf<Trimmed>('trimmed'))(
      '%s leaves HR out for the plugin, counting only what Ali can see',
      async (_, check) => {
        const answer = await send('plugin', check.ask(world));

        expect(hrMarks(world).filter((mark) => answer.text.includes(mark))).toEqual([]);
        if (!refusedOutright(answer)) {
          expect(check.shown(JSON.parse(answer.text) as never, world)).toEqual(check.ali(world));
        }
      },
    );

    it.each(checksOf<LikeMissingForPlugins>('like missing for plugins'))(
      '%s answers the plugin about HR as about something missing, though Ali may not ask',
      async (_, check) => {
        const { missing, hidden } = await aliAnswers(check, 'plugin');

        expect(missing.status).toBe(404);
        expect(hidden.length).toBeGreaterThan(0);
        expect(hidden).toEqual(check.hidden(world).map(() => missing));
      },
    );

    it.each(checksOf<TrimmedForPlugins>('trimmed for plugins'))(
      '%s leaves HR out for the plugin, though Ali may not ask',
      async (_, check) => {
        const answer = await send('plugin', check.ask(world));

        expect(hrMarks(world).filter((mark) => answer.text.includes(mark))).toEqual([]);
        expect(check.shown(JSON.parse(answer.text) as never, world)).toEqual(check.plugin(world));
      },
    );

    it.each(checksOf<LikeMissing>('like missing').filter(([, check]) => check.write))(
      '%s answers the plugin about HR as about something missing and changes nothing',
      async (_, check) => {
        await build();
        const before = await worldState(harness);
        const { missing, hidden } = await aliAnswers(check, 'plugin');

        expect(refusedOutright(missing) || missing.status === 404).toBe(true);
        expect(hidden).toEqual(check.hidden(world).map(() => missing));
        expect(await worldState(harness)).toEqual(before);
      },
    );
  });
});
