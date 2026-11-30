// AI's settings and its `connection` call, the "Connection" box's answer, on the SDK's test
// environment: AI turns on with nothing saved (never held off as "Needs settings"), and the call
// says whether AI is set up — with OpenAI a key is saved, with Other server an address is — and
// what is missing, never the key itself.
import { describe, expect, it } from 'vitest';

import { connectionOf, slow, startAi } from '../testing/ai.js';

const key = 'sk-test-4f1c9e2b7a';

describe('AI’s settings', slow, () => {
  it('turns on with nothing saved, not held off for the missing key', async () => {
    await using ps = await startAi();

    expect(ps.plugin.state).toBe('on');
  });

  it('refuses an address that doesn’t start with http:// or https://', async () => {
    await using ps = await startAi();

    await expect(ps.plugin.saveSettings({ address: 'ollama:11434/v1' })).rejects.toThrow(
      'Enter an address starting with http:// or https://',
    );
    await expect(
      ps.plugin.saveSettings({ address: 'http://ollama:11434/v1' }),
    ).resolves.toBeUndefined();
  });
});

describe('AI’s connection call', slow, () => {
  it('says OpenAI isn’t set up yet with no key saved, the default model kept', async () => {
    await using ps = await startAi();

    expect(await connectionOf(ps)).toEqual({
      setUp: false,
      provider: 'openai',
      model: 'gpt-6-luna',
      missing: 'apiKey',
      lastProblem: null,
    });
  });

  it('says OpenAI is set up once a key is saved, an address being ignored', async () => {
    await using ps = await startAi({ settings: { apiKey: key } });

    expect(await connectionOf(ps)).toEqual({
      setUp: true,
      provider: 'openai',
      model: 'gpt-6-luna',
      missing: null,
      lastProblem: null,
    });
  });

  it('says Other server isn’t set up yet with no address, even with a key', async () => {
    await using ps = await startAi({ settings: { provider: 'other', apiKey: key } });

    expect(await connectionOf(ps)).toEqual({
      setUp: false,
      provider: 'other',
      model: 'gpt-6-luna',
      missing: 'address',
      lastProblem: null,
    });
  });

  it('says Other server is set up with an address and no key', async () => {
    await using ps = await startAi({
      settings: { provider: 'other', address: 'http://ollama:11434/v1', model: 'llama3.2' },
    });

    expect(await connectionOf(ps)).toEqual({
      setUp: true,
      provider: 'other',
      model: 'llama3.2',
      missing: null,
      lastProblem: null,
    });
  });

  it('reads a save made after it started, with no restart', async () => {
    await using ps = await startAi();
    await ps.plugin.saveSettings({ apiKey: key });

    expect(await connectionOf(ps)).toMatchObject({ setUp: true });
    await ps.plugin.saveSettings({ apiKey: null });
    expect(await connectionOf(ps)).toMatchObject({ setUp: false, missing: 'apiKey' });
  });

  it('never answers the key, nor the address', async () => {
    await using ps = await startAi({
      settings: { provider: 'other', address: 'http://ollama:11434/v1', apiKey: key },
    });

    const answer = JSON.stringify(await connectionOf(ps));

    expect(answer).not.toContain(key);
    expect(answer).not.toContain('ollama');
  });

  it('answers an Admin too', async () => {
    await using ps = await startAi({ settings: { apiKey: key } });
    const admin = await ps.addPerson({ name: 'Omar Ali', role: 'admin' });

    expect(await connectionOf(ps, admin)).toMatchObject({ setUp: true });
  });
});
