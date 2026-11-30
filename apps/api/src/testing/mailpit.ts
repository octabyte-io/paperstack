import { GenericContainer, type StartedTestContainer, Wait } from 'testcontainers';

/** The one pinned Mailpit image; dev, api tests and smoke all use this tag (a test checks compose.dev.yaml). */
export const mailpitImage = 'axllent/mailpit:v1.31.5';

const smtpPort = 1025;
const httpPort = 8025;

/** One address on an email, as Mailpit reads it. */
interface MailpitAddress {
  Name: string;
  Address: string;
}

/** One email as Mailpit's API shows it. */
interface CaughtEmail {
  From: MailpitAddress;
  To: MailpitAddress[];
  ReplyTo: MailpitAddress[];
  Subject: string;
  /** The plain-text part, with `\n` line ends. */
  Text: string;
  HTML: string;
}

export interface TestMailpit {
  /** Where the api sends mail: host and SMTP port. */
  smtp: { host: string; port: number };
  /** The latest email sent to an address, or `undefined` when none came. */
  latestTo(address: string): Promise<CaughtEmail | undefined>;
  /** How many emails were sent to an address (only those whose text holds `containing`, when given). */
  countTo(address: string, containing?: string): Promise<number>;
  /** Removes every email, for a fresh start between tests. */
  clear(): Promise<void>;
  stop(): Promise<void>;
}

/**
 * Starts a throwaway Mailpit that shows what it takes on its API. By default it takes any email
 * over plain SMTP; `env` sets Mailpit's own modes, such as `MP_SMTP_AUTH` (a required username and
 * password) or `MP_SMTP_TLS_CERT` (`sans:<name>` for a self-signed certificate).
 */
export async function startTestMailpit(env: Record<string, string> = {}): Promise<TestMailpit> {
  const container: StartedTestContainer = await new GenericContainer(mailpitImage)
    .withEnvironment(env)
    .withExposedPorts(smtpPort, httpPort)
    .withWaitStrategy(Wait.forHttp('/readyz', httpPort))
    .start();
  const host = container.getHost();
  const api = `http://${host}:${String(container.getMappedPort(httpPort))}/api/v1`;

  /** The ids of the emails sent to `address` (holding `containing`, when given), newest first, up to `limit`. */
  async function idsTo(address: string, limit: number, containing?: string): Promise<string[]> {
    const words = containing === undefined ? '' : ` "${containing}"`;
    const query = new URLSearchParams({ query: `to:"${address}"${words}`, limit: String(limit) });
    const found = (await (await call(`/search?${query.toString()}`)).json()) as {
      messages: { ID: string }[];
    };
    return found.messages.map(({ ID }) => ID);
  }

  async function call(path: string, init?: RequestInit): Promise<Response> {
    const response = await fetch(`${api}${path}`, init);
    if (!response.ok) throw new Error(`Mailpit ${path} answered ${String(response.status)}`);
    return response;
  }

  return {
    smtp: { host, port: container.getMappedPort(smtpPort) },
    async latestTo(address) {
      const [id] = await idsTo(address, 1);
      if (id === undefined) return undefined;
      const email = (await (await call(`/message/${id}`)).json()) as CaughtEmail;
      // Mail travels with CRLF line ends; tests compare with plain ones.
      return { ...email, Text: email.Text.replaceAll('\r\n', '\n') };
    },
    async countTo(address, containing) {
      return (await idsTo(address, 100, containing)).length;
    },
    async clear() {
      await call('/messages', { method: 'DELETE' });
    },
    async stop() {
      await container.stop();
    },
  };
}
