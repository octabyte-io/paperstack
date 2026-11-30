import { describe, expect, it } from 'vitest';
import type { MeAnswer } from './page-gate';
import { createSharedMe, forgetSharedMe, sharedMeFor } from './shared-me';
import type { SignedIn } from './signed-in';

const jane = { user: { id: 'u1', name: 'Jane' } } as SignedIn;

/** A shared "who am I?" on a clock the test moves, and the questions it put to the api. */
function sharedOnAClock(answer: MeAnswer = { signedIn: jane }) {
  let time = 0;
  const asked: string[] = [];
  const answers: Parameters<typeof forgetSharedMe>[0] = new Map();
  const sharedMe = createSharedMe(() => time, answers);
  const ask = (session: string | undefined, fresh?: boolean) =>
    sharedMe({
      session,
      fresh,
      ask: () => {
        asked.push(session ?? 'no session');
        return Promise.resolve(answer);
      },
    });
  return {
    asked,
    ask,
    pass: (ms: number) => {
      time += ms;
    },
    change: () => {
      forgetSharedMe(answers);
    },
  };
}

describe('the shared "who am I?"', () => {
  it('asks once for a page and all the prefetches its links send', async () => {
    const { asked, ask } = sharedOnAClock();

    await ask('abc');
    const answers = await Promise.all(Array.from({ length: 40 }, () => ask('abc')));

    expect(asked).toEqual(['abc']);
    expect(answers.every((answer) => answer === answers[0])).toBe(true);
  });

  it('has requests sent while the question is out wait for its answer', async () => {
    const { asked, ask } = sharedOnAClock();

    await Promise.all([ask('abc'), ask('abc'), ask('abc')]);

    expect(asked).toEqual(['abc']);
  });

  it('asks again once the answer is older than the shared time', async () => {
    const { asked, ask, pass } = sharedOnAClock();

    await ask('abc');
    pass(sharedMeFor - 1);
    await ask('abc');
    pass(1);
    await ask('abc');

    expect(asked).toEqual(['abc', 'abc']);
  });

  it('asks again after any change sent to the api, also for a question still on its way', async () => {
    const { asked, ask, change } = sharedOnAClock();

    await ask('abc');
    change();
    await ask('abc');
    const onItsWay = ask('xyz');
    change();
    await Promise.all([onItsWay, ask('xyz')]);

    expect(asked).toEqual(['abc', 'abc', 'xyz', 'xyz']);
  });

  it('asks when told to ask afresh, and shares that answer from then on', async () => {
    const { asked, ask } = sharedOnAClock();

    await ask('abc');
    await ask('abc', true);
    await ask('abc');

    expect(asked).toEqual(['abc', 'abc']);
  });

  it('never shares between sessions, or without one', async () => {
    const { asked, ask } = sharedOnAClock();

    await ask('abc');
    await ask('xyz');
    await ask(undefined);
    await ask(undefined);

    expect(asked).toEqual(['abc', 'xyz', 'no session', 'no session']);
  });

  it.each(['signed-out', 'restoring', 'unreachable'] as const)(
    'never shares a %s answer',
    async (answer) => {
      const { asked, ask } = sharedOnAClock(answer);

      await ask('abc');
      await ask('abc');

      expect(asked).toEqual(['abc', 'abc']);
    },
  );
});
