import { createEslintConfig } from '@paperstack/config/eslint';

// Lints the root's own files; each workspace has its own eslint.config.js.
export default createEslintConfig({ tsconfigRootDir: import.meta.dirname });
