/**
 * Which PaperStack app writes a log line, sends an error report or serves metrics: web, the api,
 * or the worker (the api's image started another way, ADR 0024).
 */
export type AppName = 'web' | 'api' | 'worker';

/** The two apps of the api's image, which serve metrics and use the api's logger and reporter. */
export type ApiImageApp = Exclude<AppName, 'web'>;

/** The levels `LOG_LEVEL` takes in every app, least detail first (ADR 0130). */
export const logLevelNames = ['error', 'warn', 'info', 'debug'] as const;

/** How much an app's logs say: `LOG_LEVEL`. */
export type LogLevelName = (typeof logLevelNames)[number];
