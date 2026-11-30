# Outside contributors sign an Apache-style CLA, collected by hosted CLA Assistant

Anyone outside OctaByte signs a contributor agreement (CLA) once before their first pull request is merged. The text is the Apache Individual Contributor License Agreement, with "OctaByte" in place of "the Foundation". The contributor keeps the copyright and gives OctaByte a broad license: OctaByte may sublicense the work, offer it under other terms, including a paid commercial license, and change the license later. The text also includes a patent grant and a line where the contributor confirms that their employer allows the contribution. One CLA covers every pull request to the repository: the core, the four public npm packages and the official plugins. One reason is that the SDK ships copies of core code. Signing happens on the hosted CLA Assistant service (cla-assistant.io). Its bot asks for a one-click signature on a first pull request and blocks the merge until the contributor has signed. The service runs outside GitHub Actions, so it does not use our small Actions budget. OctaByte staff and contractors, whose work already belongs to OctaByte through their contracts, and dependency bots are on its allowlist. Everyone else signs, even for a typo fix. `CONTRIBUTING.md` at the repository root explains the rule, and the full text lives in `CLA.md` beside it, so the repository history keeps each version that people signed.

Without an agreement, GitHub's terms bring a contribution in under the repository's license only. A merged outside change would then be FSL-only, and it could not go into the commercial license planned for hosted-service providers. It would also block any later license change unless we tracked down its author.

## Considered Options

- **DCO sign-off**: grants nothing beyond the repository license, and its wording assumes an open source license.
- **No agreement, or no outside code at all**: the first keeps outside code FSL-only, and the second turns away fixes.
- **n8n's two-sentence CLA**: covers neither patents nor an employer's rights.
- **CLA Assistant as a GitHub Action**: runs on every pull request and comment, against an Actions budget that only covers release CI.
- **A separate corporate CLA**: postponed until a company asks for one. The individual CLA's employer line covers v1.0.

## Consequences

- Every first-time contributor sees a signing step, which may lose a few drive-by fixes.
- The software-licensing attorney reviews the adapted text, and confirms that staff and contractor contracts give OctaByte the rights the allowlist assumes.

Reviewed by counsel before v1.0; changes: none.
