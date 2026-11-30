import { z } from 'zod';
import { membershipRoles } from '../database/schema/index.js';
import {
  type CallFacts,
  type HookName,
  type HookOutcome,
  hookNames,
  type PluginCallOutcome,
} from './plugin-process.js';

// How the api asks the worker to run a plugin's hook, or one of its plugin calls (ADR 0086), and
// waits for the answer (ADR 0070), over the
// Valkey the queue already uses, under the queue's key prefix. The api saves the request under a
// key of its own that expires when the api stops waiting, and pushes its id onto one list; a
// worker takes the id off the list, takes the request (gone once the api stopped waiting, so a
// worker that comes back late never runs it), runs the hook and pushes the answer onto the
// request's own answer list, which the api waits on.

/** Injection token of the address of the Redis-compatible server hook requests go through. */
export const PLUGIN_HOOKS_REDIS_URL = Symbol('PluginHooksRedisUrl');

/** One hook for the worker to run. */
export interface HookRequest {
  plugin: string;
  version: string;
  hook: HookName;
  organizationId: string;
}

/** A hook request as read back from Valkey. */
const hookRequestSchema = z.object({
  plugin: z.string(),
  version: z.string(),
  hook: z.enum(hookNames),
  organizationId: z.string(),
}) satisfies z.ZodType<HookRequest>;

/** One plugin call for the worker to run, for a person the api has checked. */
export type CallRequest = CallFacts & {
  plugin: string;
  version: string;
  call: string;
  organizationId: string;
};

/** What every call request holds, wherever the call runs. */
const callFields = {
  plugin: z.string(),
  version: z.string(),
  call: z.string(),
  organizationId: z.string(),
  input: z.json(),
  person: z.object({ id: z.string(), name: z.string(), role: z.enum(membershipRoles) }),
};

/** A call request as read back from Valkey. */
export const callRequestSchema = z.discriminatedUnion('where', [
  z.object({ ...callFields, where: z.literal('document'), documentId: z.string() }),
  z.object({ ...callFields, where: z.literal('settings'), documentId: z.null() }),
]) satisfies z.ZodType<CallRequest>;

/**
 * What every request carries beside its own facts: the id of the api request it was asked in, so
 * the worker runs the hook or call under it (ADR 0130); none when no request asked.
 */
const envelopeFields = { requestId: z.string().optional() };

/**
 * Any request as read back from Valkey: a hook's, or a call's, read in full again with
 * {@link callRequestSchema}.
 */
export const requestSchema = z.discriminatedUnion('kind', [
  hookRequestSchema.extend({ kind: z.literal('hook'), ...envelopeFields }),
  z.looseObject({ kind: z.literal('call'), ...envelopeFields }),
]);

const failedSchema = z.object({
  ok: z.literal(false),
  why: z.enum(['failed', 'timed_out']),
  reason: z.string(),
});

/** A hook's answer as read back from Valkey. */
export const hookOutcomeSchema = z.discriminatedUnion('ok', [
  z.object({ ok: z.literal(true) }),
  failedSchema,
]) satisfies z.ZodType<HookOutcome>;

/** A call's answer as read back from Valkey. */
export const callOutcomeSchema = z.discriminatedUnion('ok', [
  z.object({ ok: z.literal(true), answer: z.json() }),
  failedSchema.extend({ why: z.enum(['failed', 'timed_out', 'gave_up']) }),
]) satisfies z.ZodType<PluginCallOutcome>;

/** No worker answered in time. */
type WorkerDown = { ok: false; why: 'worker_down' };

/** How a hook went, or that no worker answered in time. */
export type HookAnswer = HookOutcome | WorkerDown;

/** How a call went, or that no worker answered in time. */
export type CallAnswer = PluginCallOutcome | WorkerDown;

/** How long an answer nobody waits for any more is kept. */
export const answerKeptMs = 60_000;

/** The keys of the hook requests under `prefix`. */
export const keysOf = (prefix: string) => ({
  waiting: `${prefix}:plugin-hooks:waiting`,
  request: (id: string) => `${prefix}:plugin-hooks:request:${id}`,
  answer: (id: string) => `${prefix}:plugin-hooks:answer:${id}`,
});
