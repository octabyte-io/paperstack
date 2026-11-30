// The core license's wording (ADR 0149), written once: the license check builds the root LICENSE's
// copyright line from it, and the app's About panel and Licenses page show it, so none of them can
// drift from the LICENSE file. Root scripts import this file by its path, so it imports nothing.

const name = 'FSL-1.1-ALv2';
const licensor = 'OctaByte';
/** Set once in the year of the first public release, and never updated. */
const year = 2026;
/** The license each release becomes two years after it comes out. */
const futureLicense = 'Apache-2.0';

/** The core license: its SPDX name, its licensor and the lines PaperStack shows about it. */
export const coreLicense = {
  name,
  licensor,
  copyrightLine: `Copyright ${String(year)} ${licensor}`,
  conversionLine: `Source-available under ${name} · each release becomes ${futureLicense} two years later`,
} as const;

/** The license every public npm package carries (ADR 0154): the core's future license. */
export const publicPackageLicense = futureLicense;
