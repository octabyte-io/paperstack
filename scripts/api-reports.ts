// `pnpm api-reports`: API Extractor writes one report per public entry of the Plugin SDK and the api client (every
// `exports` path with types, so not the SDK's `manifest.schema.json`) into the package's `api-reports/` folder, from
// the built types, and removes any report no entry has. Every change to a public type then shows in the reports'
// diff. A type that a public export uses but that isn't exported itself fails (the shared settings in
// `packages/config/api-extractor.json`): export it, so it is promised and shows in a report.
// `--check` (run by `pnpm check`, after the packages are built) changes no report and fails while one is out of date.
import { mkdirSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  Extractor,
  ExtractorConfig,
  ExtractorLogLevel,
  ExtractorMessageCategory,
} from '@microsoft/api-extractor';

const rootDir = fileURLToPath(new URL('..', import.meta.url));
const settingsFile = join(rootDir, 'packages/config/api-extractor.json');
// The dev package promises its commands and the folder they build, not its types: its `./ui-build` export is our
// own tooling, so it gets no report.
const publicPackages = ['packages/plugin-sdk', 'packages/api-client'];
const refresh = 'Run `pnpm api-reports` and commit the changed reports along with the change.';
const check = process.argv.includes('--check');

interface Entry {
  path: string;
  types: string;
  report: string;
}

type Exports = Record<string, string | { types?: string }>;

/**
 * The package's public entries with types, each with its report's name: `index` for `.`, else the path's words. The
 * published `exports` are read when `publishConfig` gives them, so an entry only the workspace has (the SDK's `/core`,
 * ADR 0158) gets no report.
 */
function publicEntries(packageDir: string): Entry[] {
  const { exports, publishConfig } = JSON.parse(
    readFileSync(join(packageDir, 'package.json'), 'utf8'),
  ) as {
    exports: Exports;
    publishConfig?: { exports?: Exports };
  };
  return Object.entries(publishConfig?.exports ?? exports).flatMap(([path, target]) =>
    typeof target === 'object' && target.types !== undefined
      ? [
          {
            path,
            types: target.types,
            report: path === '.' ? 'index' : path.slice('./'.length).replaceAll('/', '-'),
          },
        ]
      : [],
  );
}

const failures: string[] = [];
function fail(message: string): void {
  console.error(`API reports: ${message}`);
  failures.push(message);
}

for (const packageFolder of publicPackages) {
  const packageDir = join(rootDir, packageFolder);
  const reportDir = join(packageDir, 'api-reports');
  const entries = publicEntries(packageDir);
  mkdirSync(reportDir, { recursive: true });

  const kept = new Set(entries.map((entry) => `${entry.report}.api.md`));
  for (const file of readdirSync(reportDir).filter((name) => !kept.has(name))) {
    if (check) fail(`${packageFolder}/api-reports/${file} is no public entry's report. ${refresh}`);
    else rmSync(join(reportDir, file));
  }

  for (const entry of entries) {
    const settings = ExtractorConfig.loadFile(settingsFile);
    settings.projectFolder = packageDir;
    settings.mainEntryPointFilePath = join(packageDir, entry.types);
    settings.apiReport = { ...settings.apiReport, enabled: true, reportFileName: entry.report };
    const config = ExtractorConfig.prepare({
      configObject: settings,
      configObjectFullPath: settingsFile,
      packageJsonFullPath: join(packageDir, 'package.json'),
    });
    const place = `${config.packageJson?.name ?? packageFolder} "${entry.path}" (${packageFolder}/api-reports/${entry.report}.api.md)`;
    const result = Extractor.invoke(config, {
      localBuild: !check,
      messageCallback(message) {
        // Only problems are shown: no progress lines, and in a check no word on the changed report, told below.
        if (
          message.logLevel === ExtractorLogLevel.Info ||
          message.logLevel === ExtractorLogLevel.Verbose ||
          (check && message.category === ExtractorMessageCategory.Console)
        ) {
          message.handled = true;
        }
      },
    });
    if (result.errorCount > 0)
      fail(`${place} has ${String(result.errorCount)} error(s), shown above.`);
    else if (check && result.apiReportChanged) {
      fail(
        `${place} is out of date with the built types (the new report is in ${packageFolder}/dist/api-reports/). ${refresh}`,
      );
    } else if (!result.succeeded) fail(`${place} failed, as shown above.`);
  }
}

if (failures.length > 0) process.exit(1);
