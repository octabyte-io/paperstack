import { writeFileSync } from 'node:fs';
import {
  builtFingerprintsFile,
  builtUIFingerprintsOf,
  repoPluginsPath,
} from './official-plugins.js';

// Runs from the compiled build (`dist/`), after the repo's plugins are built: writes the
// fingerprints of the official plugins' UI files into what the api ships (ADR 0090), so a released
// image keeps the fingerprints of what its release built.
const fingerprints = await builtUIFingerprintsOf(repoPluginsPath);
writeFileSync(builtFingerprintsFile, `${JSON.stringify(fingerprints, null, 2)}\n`);
