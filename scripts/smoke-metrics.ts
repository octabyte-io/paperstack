// Metrics on the smoke install for `pnpm smoke` (scripts/smoke.ts), ADR 0144: the install sets
// METRICS_PORT and METRICS_TOKEN (envSettings), so the api and the worker each serve /metrics on port
// 9464 inside the private network. Scraped from inside the api container, as Prometheus on that network
// would: api:9464 and worker:9464 answer the token, refuse a missing or wrong one, and hold no id; and
// /metrics is never served through web's public port.
import { envSettings, inApi } from './smoke-compose.ts';
import { expectEqual, get, signIn, step } from './smoke-http.ts';

/** The metrics token the smoke install sets. */
const metricsToken = envSettings['METRICS_TOKEN'] ?? '';

/** The metrics addresses on the install's private network. */
const addresses = { api: 'http://api:9464/metrics', worker: 'http://worker:9464/metrics' };

/** Fetches `url` and prints its status and body as JSON; argument 2 is the Authorization header. */
const scrapeScript =
  'fetch(process.argv[1],{headers:process.argv[2]?{authorization:process.argv[2]}:{}})' +
  '.then(async(r)=>console.log(JSON.stringify({status:r.status,body:await r.text()})))';

/** A scrape of `url` from inside the api container, sending `authorization` when given. */
async function scrapeInNetwork(
  url: string,
  authorization = '',
): Promise<{ status: number; body: string }> {
  const printed = await inApi(`node -e '${scrapeScript}' '${url}' '${authorization}'`);
  return JSON.parse(printed) as { status: number; body: string };
}

const uuid = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;

/**
 * Checks metrics on the running install of PaperStack `version`, signing `owner` in for the web
 * check.
 */
export async function metricsAreServedPrivately(
  owner: { email: string; password: string },
  version: string,
): Promise<void> {
  await step('api:9464 and worker:9464 serve their metrics to the metrics token', async () => {
    for (const [app, url] of Object.entries(addresses)) {
      const scraped = await scrapeInNetwork(url, `Bearer ${metricsToken}`);
      expectEqual(scraped.status, 200, `${app} metrics status`);
      expectEqual(
        scraped.body.includes(`paperstack_build_info{app="${app}",version="${version}"} 1`),
        true,
        `${app} build info`,
      );
      expectEqual(uuid.test(scraped.body), false, `${app} metrics hold an id`);
    }
    const api = await scrapeInNetwork(addresses.api, `Bearer ${metricsToken}`);
    expectEqual(
      api.body.includes('paperstack_http_requests_total{method="POST",route="/api/v1/setup"'),
      true,
      'api counts setup by its route',
    );
  });
  await step('a scrape without the metrics token, or with a wrong one, gets 401', async () => {
    for (const [app, url] of Object.entries(addresses)) {
      expectEqual((await scrapeInNetwork(url)).status, 401, `${app} without a token`);
      expectEqual(
        (await scrapeInNetwork(url, 'Bearer not-the-token')).status,
        401,
        `${app} with a wrong token`,
      );
    }
  });
  await step("/metrics is not found through web's public port", async () => {
    const cookie = await signIn(owner.email, owner.password);
    for (const path of ['/metrics', '/api/metrics']) {
      const signedIn = await get(path, cookie);
      expectEqual(signedIn.status, 404, `GET ${path} signed in`);
      expectEqual(signedIn.body.includes('paperstack_'), false, `GET ${path} holds metrics`);
      const signedOut = await get(path);
      expectEqual(signedOut.body.includes('paperstack_'), false, `GET ${path} signed out`);
    }
  });
}
