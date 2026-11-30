import { HttpStatus, Inject, Injectable, Logger, SetMetadata } from '@nestjs/common';
import { ProblemException } from '../api-pattern/problem.js';
import { countedIp } from '../counts/ip-count-key.js';
import type { FloodLimitSettings } from '../settings/settings.js';
import { type Bucket, TokenBuckets } from './token-buckets.js';

/** Injection token of the flood limit's numbers, from the `RATE_LIMIT_*` settings. */
export const FLOOD_LIMITS = Symbol('FloodLimits');

/** The counts a signed-in user's requests are taken from; each request uses exactly one. */
export type UserCount = 'general' | 'uploads' | 'search';

export const floodCountKey = 'paperstack:flood-count';
export const notFloodLimitedKey = 'paperstack:not-flood-limited';

/**
 * Counts a signed-in endpoint's requests as uploads or searches, apart from the general count
 * every other signed-in request uses. Signed-out requests are always counted per IP.
 */
export const FloodCount = (count: Exclude<UserCount, 'general'>) =>
  SetMetadata(floodCountKey, count);

/**
 * Leaves an endpoint (or a whole controller) out of the flood limit: only for health and
 * readiness checks and what web checks on every page, which must never fail.
 */
export const NotFloodLimited = () => SetMetadata(notFloodLimitedKey, true);

/**
 * How a signed-in request came in: a browser's session, one of the user's access tokens, or a
 * plugin screen (the user's session plus the plugin header, ADR 0091).
 */
export type CameThrough = 'browser' | 'token' | 'screen';

/** The part of a user's count keys, and of the log line, for what their requests came through. */
const throughParts: Record<CameThrough, { key: string; who: (userId: string) => string }> = {
  browser: { key: 'user', who: (userId) => `user ${userId}` },
  token: { key: 'user-tokens', who: (userId) => `user ${userId}'s access tokens` },
  screen: { key: 'user-screens', who: (userId) => `user ${userId}'s plugin screens` },
};

/**
 * Who a signed-in request is counted as: the user, with one set of counts for their browser,
 * another shared by all their access tokens and a third shared by all their plugin screens, so a
 * runaway script or panel can't lock them out of the web app and more tokens or plugins don't
 * give more allowance.
 */
const userKey = (count: UserCount, userId: string, through: CameThrough) =>
  `flood:${count}:${throughParts[through].key}:${userId}`;
/** A plugin's counts in one organization, apart from every person's (ADR 0072). */
const pluginKey = (count: UserCount, organizationId: string, name: string) =>
  `flood:${count}:plugin:${organizationId}:${name}`;
const ipKey = (ip: string) => `flood:signed-out:ip:${ip}`;

const refusal = (waitFor: number) =>
  new ProblemException(
    HttpStatus.TOO_MANY_REQUESTS,
    'rate_limited',
    'Too many requests. Wait a moment and try again.',
    { headers: { 'retry-after': String(Math.max(1, Math.ceil(waitFor / 1000))) } },
  );

/**
 * The flood limit: no one account, runaway script or anonymous visitor can flood the api. Each
 * count is a token bucket; a request takes one token, and with none left it is refused with
 * `429 rate_limited` and the wait until the next token. Only the extra requests are refused,
 * nobody is ever paused. A group whose number is 0 is off.
 */
@Injectable()
export class FloodLimit {
  private readonly logger = new Logger('FloodLimit');
  private readonly buckets: Record<UserCount | 'signedOut', Bucket | undefined>;

  constructor(
    private readonly tokens: TokenBuckets,
    @Inject(FLOOD_LIMITS) limits: FloodLimitSettings,
  ) {
    const bucket = (jar: number, perMinute: number) =>
      perMinute === 0 ? undefined : { jar, perMinute };
    this.buckets = {
      general: bucket(limits.general, limits.general),
      // A big jar, so a bulk upload of 10 minutes' worth goes through at full speed.
      uploads: bucket(limits.uploads * 10, limits.uploads),
      search: bucket(limits.search, limits.search),
      signedOut: bucket(limits.signedOut, limits.signedOut),
    };
  }

  /**
   * Takes a signed-in user's request from their `count` for what it came `through`, or refuses
   * it.
   */
  async signedIn(count: UserCount, userId: string, through: CameThrough): Promise<void> {
    const who = throughParts[through].who(userId);
    await this.take(userKey(count, userId, through), this.buckets[count], `${who} (${count})`);
  }

  /**
   * Takes a request of plugin `name` in organization `organizationId` from its own `count`
   * there, with a user's numbers, or refuses it.
   */
  async plugin(count: UserCount, organizationId: string, name: string): Promise<void> {
    await this.take(
      pluginKey(count, organizationId, name),
      this.buckets[count],
      `plugin ${name} in organization ${organizationId} (${count})`,
    );
  }

  /**
   * Takes a request that isn't signed in from its IP's count, or refuses it; the log never names
   * the IP (ADR 0130).
   */
  async signedOut(ip: string | undefined): Promise<void> {
    await this.take(ipKey(countedIp(ip)), this.buckets.signedOut, 'one IP address (not signed in)');
  }

  private async take(key: string, bucket: Bucket | undefined, who: string): Promise<void> {
    if (!bucket) return;
    const { waitFor, firstRefusal } = await this.tokens.take(key, bucket);
    if (waitFor === 0) return;
    if (firstRefusal) {
      this.logger.warn(`Flood limit: too many requests from ${who}; refusing the extra ones`);
    }
    throw refusal(waitFor);
  }
}
