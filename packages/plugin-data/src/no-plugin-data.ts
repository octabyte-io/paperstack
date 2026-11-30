// `ctx.db` of a plugin that keeps no data: the api's plugin runner and the SDK's test environment
// give it to a plugin that ships no migrations. Its own entry, free of any database code, so a
// process that keeps no data loads none.

/** `ctx.db` of a plugin that keeps no data, which throws at any use, saying why. */
export const noPluginData: unknown = new Proxy(
  {},
  {
    // Not a promise, so handing it on through `await` doesn't count as using it.
    get(_, key) {
      if (key === 'then') return undefined;
      throw new Error(
        'ctx.db can’t be used: this plugin keeps no data, as it ships no migrations.',
      );
    },
  },
);
