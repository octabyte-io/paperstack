// Where a plugin's imports of the libraries PaperStack supplies load from in its own process (ADR
// 0074, ADR 0141). A plugin lists the SDK and Drizzle only as dev and peer dependencies, so its
// imports of them (and of their entries, such as `/manifest` or `drizzle-orm/pg-core`) are resolved
// here, whoever imports them: the SDK from the runner, so the server's own copy, and Drizzle from
// the plugin data package, which builds `ctx.db` on it. That is the plugins' own Drizzle copy, on the
// fixed line the SDK's peer range names, kept apart from the Drizzle the api itself runs on, so the
// api's upgrades never move it and a plugin's tables and its `ctx.db` share one Drizzle. Plain
// JavaScript, like the runner.
import { registerHooks } from 'node:module';

/** @typedef {{ sdkFrom: string, drizzleFrom: string }} SuppliedPlaces */

/**
 * The places supplied imports resolve from, as file URLs: the runner's for the SDK, the plugin data
 * package's for Drizzle.
 * @type {SuppliedPlaces}
 */
const runnerPlaces = {
  sdkFrom: import.meta.resolve('./plugin-runner.js'),
  drizzleFrom: import.meta.resolve('@paperstack/plugin-data'),
};

/**
 * Makes every import of the SDK or Drizzle in this process resolve from `places` (the runner's own
 * unless given).
 * @param {SuppliedPlaces} [places]
 */
export function registerSuppliedImports(places = runnerPlaces) {
  /** @type {[string, string][]} */
  const supplied = [
    ['@octabyte-io/paperstack-plugin-sdk', places.sdkFrom],
    ['drizzle-orm', places.drizzleFrom],
  ];
  registerHooks({
    resolve(specifier, context, nextResolve) {
      const from = supplied.find(
        ([name]) => specifier === name || specifier.startsWith(`${name}/`),
      )?.[1];
      return nextResolve(specifier, from === undefined ? context : { ...context, parentURL: from });
    },
  });
}
