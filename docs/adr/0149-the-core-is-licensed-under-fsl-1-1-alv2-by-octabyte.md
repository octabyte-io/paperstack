# The core is licensed under FSL-1.1-ALv2 by OctaByte

The core uses the Functional Source License 1.1 with Apache 2.0 as its future license (FSL-1.1-ALv2), unchanged, with "OctaByte" as the licensor and the copyright line "Copyright 2026 OctaByte", set once in the year of the first public release and not updated each year. It is the only ready-made license that passes all four of our tests with no drafting of our own: a business may run PaperStack for itself, hire a provider to run it on infrastructure it controls, and buy consulting or support, but nobody may sell PaperStack as a hosted service. Each release becomes Apache 2.0 two years after it comes out. Apache was chosen over MIT for its patent grant.

"The core" is everything in the repository except the four public npm packages (the Plugin SDK, the api client, the plugin dev tools and the plugin scaffold) and the official plugins, which carry their own licenses. The SDK copies code in from a few private core packages, and those copies ship under the SDK's license. The originals in the repository stay core. We keep FSL's built-in trademark sentence and add no other clause about the PaperStack name.

## Considered Options

- **BSL 1.1**: passes only through an Additional Use Grant that we would write ourselves, so it is a custom license in a standard wrapper.
- **Elastic License 2.0**: leaves unclear whether a business may have a managed service provider run it.
- **Sustainable Use License (n8n)**: relies on its FAQ for the hired-provider and consulting cases, and forbids any commercial redistribution.
- **AGPL with a commercial license on top**: lets anyone sell hosting.
- **A fully custom license**: everything has to be drafted and defended by us.

## Consequences

- Accepted gaps: FSL does not forbid hosting PaperStack for others for free; its "Competing Use" clause is broad ("same or substantially similar functionality"); the two-year delay is fixed.
- PaperStack is described as source-available (FSL calls itself Fair Source), never as open source, until a release has converted.
- Sharp loads LGPL-3 libvips into the core, and LGPL-3 §4 requires that the combined work's terms allow modifying that part and reverse engineering it for debugging. FSL does not forbid this, and the software-licensing attorney confirms it, together with whether "OctaByte" is the right legal name for the licensor.

Reviewed by counsel before v1.0; changes: none.
