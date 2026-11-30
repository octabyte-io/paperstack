import { paperstackVersion } from '../version.js';
import { repoPluginsPath } from './official-plugins.js';
import { shipBuiltInPlugins } from './ship-built-in-plugins.js';

// Runs from the compiled build (`dist/`), after the repo's plugins are built. With no argument (the
// api's own build) it only checks each built-in plugin is versioned with PaperStack, failing the
// build when one isn't; the image build passes the built-in plugins place to copy them into
// (ADR 0118).
await shipBuiltInPlugins(repoPluginsPath, paperstackVersion, process.argv[2]);
