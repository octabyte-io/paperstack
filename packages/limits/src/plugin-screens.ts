// What both ends of a plugin screen's paths agree on, private to PaperStack: our page and the api
// name a screen's requests the same way, and our page and the frame starter code speak the same
// message bridge (ADR 0106, ADR 0091).

/**
 * The request header naming the plugin a request comes through (ADR 0091): our page sends it with
 * every request a plugin screen makes, beside the person's own sign-in.
 */
export const pluginScreenHeader = 'paperstack-plugin';

/** The message bridge version our page and the frame starter code speak; another one is refused. */
export const bridgeVersion = 1;

/** Whether `value` is an object (not a list): a bridge message's shape is checked from here. */
export const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
