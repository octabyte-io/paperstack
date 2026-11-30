# Plugin tools are Apache-2.0, official plugins FSL, examples MIT-0, and third-party plugins any license

The four public npm packages (the Plugin SDK, the api client, the plugin dev tools and the plugin scaffold) are licensed Apache-2.0 by OctaByte, including the core code the SDK copies in, so anyone may build any kind of plugin on them, and the patent grant matches the core's future license. The official AI and OCR plugins carry the core license (FSL-1.1-ALv2, licensor OctaByte) in their own LICENSE file, because they ship in the image as PaperStack features and a hosted competitor should not get them free from day one. The example plugins and the files the scaffold writes into a new plugin are MIT-0, so code people copy to start a plugin leaves them no notice to carry.

A third-party plugin may use any license, be closed source, be sold, be shared or sold on its own, and call an outside service its author runs, with no permission from OctaByte. Two limits only: core code copied into a plugin beyond what the SDK ships stays under the core license, and a plugin never changes the core's terms (wrapping PaperStack in a plugin doesn't make selling it as a hosted service allowed). The core is protected by its own license, not by restricting plugins.

## Considered Options

- **MIT for the public packages**: just as permissive, but no patent grant.
- **FSL for the public packages**: its "Competing Use" clause would put off authors of closed or paid plugins.
- **Apache-2.0 for AI and OCR**: would hand a hosted competitor our product features from the first release.
- **Apache-2.0 for the examples and scaffold output**: every plugin made from them would have to carry an OctaByte notice.

## Consequences

- The scaffold writes `"license": "UNLICENSED"` (all rights reserved) into a new plugin, with no LICENSE file and a README line on choosing a license before sharing it. It never picks an open license for the author, and asks no extra question.
- The plugin manifest gets no `license` field for 1.0: a plugin's license lives in its `package.json` and LICENSE file. If the approval screen ever shows a license, an optional manifest field can be added later without a break (ADR 0148).

Reviewed by counsel before v1.0; changes: none.
