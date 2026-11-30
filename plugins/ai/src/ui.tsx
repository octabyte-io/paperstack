// AI's plugin UI file: its "AI suggestions" section in a document's details (see
// `suggestions-section.tsx`) and its "Connection" box on its settings page (see
// `connection-section.tsx`). AI is an official plugin, so PaperStack draws it natively in its own
// solid card. It styles itself inline on the app's colour variables, so light, dark and system
// mode follow: the app's Tailwind build never sees this file.
import { defineUI } from '@octabyte-io/paperstack-plugin-sdk/ui';

import { ConnectionSection } from './connection-section.js';
import { SuggestionsSection } from './suggestions-section.js';

export default defineUI({
  sections: { suggestions: SuggestionsSection },
  settingsSections: { connection: ConnectionSection },
});
