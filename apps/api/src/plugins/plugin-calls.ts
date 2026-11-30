import { HttpStatus, Injectable } from '@nestjs/common';
import { type PluginCall } from '@octabyte-io/paperstack-plugin-sdk/manifest';
import { callLevels } from '@octabyte-io/paperstack-plugin-sdk/core';
import { pluginCallLimits } from '@paperstack/limits';
import { ProblemException } from '../api-pattern/problem.js';
import { validationFailed } from '../api-pattern/validation.js';
import { AuditRecorder } from '../audit/recorder.js';
import { Database, type Transaction } from '../database/database.js';
import { seenDocumentAccess } from '../documents/document-in-use.js';
import { documentNotFound, isDocumentId } from '../documents/document-not-found.js';
import { checkRoleHolds } from '../roles/actions.js';
import type { SignedInContext } from '../sessions/signed-in.js';
import { reaches } from '../sight/levels.js';
import { Sight } from '../sight/sight.js';
import { foldersHiddenFromPlugins, SightService } from '../sight/sight.service.js';
import type { PluginCallAnswer, RunPluginCallInput } from './plugin-calls.schemas.js';
import { PluginCommands } from './plugin-commands.js';
import { factLinesOf } from './plugin-facts.js';
import type { CallAnswer } from './plugin-hook-channel.js';
import type { CallPlace } from './plugin-process.js';
import { PluginHookRequests } from './plugin-hook-requests.js';
import { PluginTimings } from './plugin-timings.js';

/**
 * Where `call` runs, given the `documentId` sent: on that document for a document call, on none
 * for a settings call (ADR 0109). Refuses with `400 validation_failed` a document call sent no
 * document and a settings call sent one, so plugin code never has to guess.
 */
function onWhat(call: PluginCall, documentId: string | undefined): CallPlace {
  if (call.where === 'settings') {
    if (documentId === undefined) return { where: 'settings', documentId: null };
    throw validationFailed([
      {
        field: 'documentId',
        message: `${call.label} runs from the settings page, on no document.`,
      },
    ]);
  }
  if (documentId !== undefined) return { where: 'document', documentId };
  throw validationFailed([
    { field: 'documentId', message: `${call.label} runs on a document: send its id.` },
  ]);
}

/**
 * Plugin calls (ADR 0086): a signed-in person asks for one of a plugin's calls on a document, the
 * api checks them here, before any plugin code runs, then asks the worker, whose plugin process
 * runs the call and answers. The plugin's own API calls stay limited by its approved scopes. A call
 * gets one try within its time limit, and at most 20 calls of one plugin run at once.
 */
@Injectable()
export class PluginCalls {
  /** How many calls of each plugin, by name, this api is waiting on now. */
  private readonly running = new Map<string, number>();

  constructor(
    private readonly database: Database,
    private readonly commands: PluginCommands,
    private readonly sight: SightService,
    private readonly requests: PluginHookRequests,
    private readonly recorder: AuditRecorder,
    private readonly timings: PluginTimings,
  ) {}

  /**
   * Runs call `key` of plugin `name` for `signedIn` on `body.documentId`, and answers what the
   * plugin answered. Checked in this order: the plugin is installed, fits, can be read, is on and
   * has its required settings (the `409` codes of plugin commands, or `404 plugin_not_found`); its
   * manifest lists the call (`404 plugin_call_not_found`); a document is sent for a document call
   * and none for a settings call (`400 validation_failed`); the person's role holds the call's
   * action (`403 not_allowed`; a settings call's is `plugins.manage`, ADR 0109); and, for a
   * document call, the person reaches the document in use at View for a read call or Edit for a
   * change call, and the plugin can see it, else `404 document_not_found` as for a missing one.
   * Past those, `429 plugin_too_many_calls` when 20 calls of the plugin run already. A change call
   * that passed every check is written as a `plugin.call_run` entry naming the person, about the
   * document (or, for a settings call, the plugin); a read call writes nothing. Then the worker's
   * answer, with the plugin fact lines the call answers judged one by one: `503 plugin_unavailable` when
   * none came, `504 plugin_call_timed_out` at the time limit, `502 plugin_call_failed` when the
   * call failed (with the plugin's message when it gave up).
   */
  async run(
    signedIn: SignedInContext,
    name: string,
    key: string,
    { documentId, input = null }: RunPluginCallInput,
  ): Promise<PluginCallAnswer> {
    const { organizationId, role } = signedIn.membership;
    const plugin = await this.commands.runnable(organizationId, name);
    const { displayName, version } = plugin.manifest;
    const slot = { taken: false };
    try {
      // A change call's entry is written once every check passed, before the plugin runs, so it
      // comes before the changes the plugin then makes as itself.
      const call = await this.database.db.transaction(async (tx) => {
        await this.commands.lockOn(tx, plugin, organizationId, {
          offDetail: `${displayName} is off. Turn it on to use it.`,
          cantBe: 'can’t be used',
        });
        const found = plugin.manifest.calls?.find((each) => each.key === key);
        if (!found) {
          throw new ProblemException(
            HttpStatus.NOT_FOUND,
            'plugin_call_not_found',
            `${displayName} has no call ${key}.`,
          );
        }
        const on = onWhat(found, documentId);
        checkRoleHolds(role, found.needs);
        const subject =
          on.where === 'document'
            ? {
                kind: 'document' as const,
                id: on.documentId,
                name: await this.checkDocument(tx, signedIn, on.documentId, found),
              }
            : { kind: 'plugin' as const, id: name, name: displayName };
        // Taken here, so a call refused for too many at once writes no entry (the transaction
        // rolls back); given back below once the worker answered, or when the entry failed.
        this.takeOne(name, displayName);
        slot.taken = true;
        if (found.kind === 'change') {
          await this.recorder.record(tx, signedIn, {
            activity: 'plugin.call_run',
            subject,
            details: { plugin: name, pluginName: displayName, call: found.key, label: found.label },
          });
        }
        return { found, on };
      });
      const answer = await this.requests.askCall({
        plugin: name,
        version,
        call: key,
        organizationId,
        ...call.on,
        input,
        person: { id: signedIn.user.id, name: signedIn.user.name, role },
      });
      if (answer.ok) {
        const facts = factLinesOf(plugin.manifest, key, answer.answer);
        return facts ? { answer: answer.answer, facts } : { answer: answer.answer };
      }
      throw this.problemOf(answer, `${call.found.label} of ${displayName}`, displayName);
    } finally {
      if (slot.taken) this.giveBack(name);
    }
  }

  /**
   * Counts one more call of plugin `name` as running, unless as many as may run at once are
   * running already (`429 plugin_too_many_calls`). Each taken call is given back with `giveBack`.
   */
  private takeOne(name: string, displayName: string): void {
    const running = this.running.get(name) ?? 0;
    if (running >= pluginCallLimits.mostAtOnce) {
      throw new ProblemException(
        HttpStatus.TOO_MANY_REQUESTS,
        'plugin_too_many_calls',
        `${displayName} is busy with ${String(pluginCallLimits.mostAtOnce)} calls already, try again shortly.`,
      );
    }
    this.running.set(name, running + 1);
  }

  /** Counts one call of plugin `name` taken with `takeOne` as no longer running. */
  private giveBack(name: string): void {
    const left = (this.running.get(name) ?? 1) - 1;
    if (left > 0) this.running.set(name, left);
    else this.running.delete(name);
  }

  /** The problem answering a call (`named` its label and plugin) that didn't answer. */
  private problemOf(
    answer: Extract<CallAnswer, { ok: false }>,
    named: string,
    displayName: string,
  ): ProblemException {
    switch (answer.why) {
      case 'worker_down':
        return new ProblemException(
          HttpStatus.SERVICE_UNAVAILABLE,
          'plugin_unavailable',
          `${displayName} can’t answer right now, try again.`,
        );
      case 'timed_out':
        return new ProblemException(
          HttpStatus.GATEWAY_TIMEOUT,
          'plugin_call_timed_out',
          `${named} took longer than ${String(this.timings.pluginCallLimitMs / 1000)} seconds.`,
        );
      case 'gave_up':
        return new ProblemException(HttpStatus.BAD_GATEWAY, 'plugin_call_failed', answer.reason);
      case 'failed':
        return new ProblemException(
          HttpStatus.BAD_GATEWAY,
          'plugin_call_failed',
          `${named} failed.`,
        );
    }
  }

  /**
   * Refuses with `404 document_not_found` unless document `documentId` is in use, `signedIn`
   * reaches it at the level `call` needs, and plugins can see it (ADR 0061): not limited and not
   * in a limited folder. Answers the document's title. Reads inside `tx`, so a call holds one pooled
   * connection while it is checked.
   */
  private async checkDocument(
    tx: Transaction,
    signedIn: SignedInContext,
    documentId: string,
    call: PluginCall,
  ): Promise<string> {
    if (!isDocumentId(documentId)) throw documentNotFound();
    const { organizationId } = signedIn.membership;
    const sight = await this.sight.of(signedIn, tx);
    const found = await seenDocumentAccess(tx, sight, organizationId, documentId);
    const level = found && sight.levelOn(found);
    if (!found || level === undefined || !reaches(level, callLevels[call.kind])) {
      throw documentNotFound();
    }
    const plugins = Sight.ofPlugin(await foldersHiddenFromPlugins(tx, organizationId));
    if (plugins.levelOn({ ...found, ownLevel: null }) === undefined) throw documentNotFound();
    return found.title;
  }
}
