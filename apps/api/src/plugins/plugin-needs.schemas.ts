import { z } from 'zod';

/**
 * A plugin another one needs that isn't running in the caller's organization now, so the needing
 * plugin can't be turned on: `missing` (not in the plugins folder, or its folder can't be read),
 * `wrong_version` (the version there doesn't fit the range), `not_installed`, `off`, or `held_off`
 * (installed and on, but held off for a reason of its own, a need of its own among them). A needed
 * plugin waiting on "Needs approval" runs on its old approval, so it meets the need.
 */
export const UnmetPluginNeed = z
  .object({
    /** The needed plugin's fixed name. */
    name: z.string(),
    /** Its display name, as in `requires`. */
    displayName: z.string(),
    /** The versions of it that will do, exactly as the manifest writes them. */
    range: z.string(),
    problem: z.enum(['missing', 'not_installed', 'off', 'held_off', 'wrong_version']),
    /**
     * Its version there now: the one taken in once installed, else the one in the plugins folder;
     * empty while it is `missing`.
     */
    version: z.string(),
    /**
     * Why, in the words refusals and Settings → Plugins put in brackets after the need: "it isn’t
     * in the plugins folder", "1.0.0 is here", "it isn’t installed", "it is off" or "it is held off".
     */
    why: z.string(),
  })
  .meta({ id: 'UnmetPluginNeed' });

export type UnmetPluginNeed = z.infer<typeof UnmetPluginNeed>;

/** An installed plugin in the caller's organization that needs another. */
export const PluginDependent = z
  .object({
    /** The dependent plugin's fixed name. */
    name: z.string(),
    /** Its display name. */
    displayName: z.string(),
  })
  .meta({ id: 'PluginDependent' });

export type PluginDependent = z.infer<typeof PluginDependent>;
