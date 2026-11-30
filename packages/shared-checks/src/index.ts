// The one private set of shared checks that keeps the plugin SDK's test environment in step with
// the real PaperStack (ADR 0098): written once, run in the SDK's tests against the test
// environment and in the api's tests against a real api, through the real api-client both times.
// Each check expects the same status, `code` and problem shape on both sides (only `detail` may be
// worded differently), and every answer the shape the public OpenAPI file promises. Never published.
import { describe, it } from 'vitest';

import { expectAnswerShape } from './answer-shapes.js';
import type { Check, CheckGroup, Organization, Side } from './check.js';
import { differsOnPurpose } from './differs-on-purpose.js';
import { accessChecks } from './access-checks.js';
import { fieldChecks } from './field-checks.js';
import { folderChecks } from './folder-checks.js';
import { normalCases } from './normal-cases.js';
import { pluginChecks } from './plugin-checks.js';
import { pluginTextChecks } from './plugin-text-checks.js';
import { ruleChecks } from './rule-checks.js';
import { searchChecks } from './search-checks.js';
import { teamChecks } from './team-checks.js';
import { versionTrashChecks } from './version-trash-checks.js';

export type { Organization, Side } from './check.js';
export { type CallOrganization, type CallSide, runCallChecks } from './call-checks.js';
export { callPlugin } from './call-plugin.js';
export {
  type FailedEventSeen,
  type JobRunSeen,
  type PersonRole,
  type PressOutcome,
  type RunningPlugin,
  runRuntimeChecks,
  type RuntimeSide,
} from './runtime-checks.js';
export { runtimePlugin } from './runtime-plugin.js';

/** Every public operation the shared checks hold a normal case of, by its operation id. */
export const operationsWithNormalCase: readonly string[] = normalCases.map(
  (normal) => normal.operation,
);

const answersInShape: CheckGroup = {
  name: 'every answered operation',
  checks: normalCases.map((normal): Check => ({
    name: `answers ${normal.operation} in the shape the public file promises`,
    pluginScopes: normal.pluginScopes,
    run: async (organization) => {
      expectAnswerShape(normal.operation, await normal.run(organization));
    },
  })),
};

const groups: readonly CheckGroup[] = [
  answersInShape,
  ...ruleChecks,
  ...versionTrashChecks,
  folderChecks,
  ...accessChecks,
  ...pluginChecks,
  ...pluginTextChecks,
  ...fieldChecks,
  ...searchChecks,
  ...teamChecks,
  differsOnPurpose,
];

/**
 * Why each check that differs on purpose does, oldest mark first, once each: what the test
 * environment keeps simple, which the author docs list word for word.
 */
export const keptSimple: readonly string[] = [
  ...new Set(
    groups.flatMap((group) => group.checks.flatMap((check) => check.differsOnPurpose ?? [])),
  ),
];

/** Runs `check` in an organization of its own on `side`, closing it after. */
async function runIn(side: Side, check: Check): Promise<void> {
  const organization: Organization = await side.organization({
    pluginScopes: check.pluginScopes ?? [],
  });
  try {
    await check.run(organization);
  } finally {
    await organization.close?.();
  }
}

/**
 * Registers every shared check against `side` with the test runner (Vitest), one test each; a
 * check that differs on purpose is skipped on the test environment, its reason in its name.
 */
export function runSharedChecks(side: Side): void {
  describe(`the shared checks, against the ${side.name}`, () => {
    for (const group of groups) {
      describe(group.name, () => {
        for (const check of group.checks) {
          const { differsOnPurpose: reason } = check;
          const name =
            reason === undefined ? check.name : `${check.name} (differs on purpose: ${reason})`;
          const test = reason !== undefined && side.name !== 'real api' ? it.skip : it;
          test(name, () => runIn(side, check));
        }
      });
    }
  });
}
