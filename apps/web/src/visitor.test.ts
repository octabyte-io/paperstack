import { describe, expect, it } from 'vitest';
import { readTrustedProxies } from './trusted-proxies';
import {
  type Connection,
  decideVisitor,
  headersForApi,
  sentSessionCookie,
  visitorAddress,
} from './visitor';

const page = new URL('http://paperstack.lan:3000/documents');

/** Who the visitor is on `connection`, believing the default proxies or the `list` given. */
function visitorOn(connection: Partial<Connection>, list?: string) {
  const read = readTrustedProxies(list);
  if (!read.ok) throw new Error(read.problem);
  return decideVisitor(
    { peer: '172.18.0.1', encrypted: false, headers: { host: 'web:3000' }, ...connection },
    read.trusts,
  );
}

describe('who the visitor is', () => {
  const forwarded = {
    'x-forwarded-for': '203.0.113.7',
    'x-forwarded-proto': 'https',
    'x-forwarded-host': 'docs.example.com',
    host: 'web:3000',
  };

  it('is what a trusted proxy in front reports: address, scheme and host', () => {
    expect(visitorOn({ headers: forwarded })).toEqual({
      ip: '203.0.113.7',
      scheme: 'https',
      host: 'docs.example.com',
    });
  });

  it('is its own connection when the hop in front is not trusted, whatever it claims', () => {
    expect(visitorOn({ peer: '203.0.113.50', headers: forwarded })).toEqual({
      ip: '203.0.113.50',
      scheme: 'http',
      host: 'web:3000',
    });
    // Setting the list replaces the default: a private peer is no longer believed.
    expect(visitorOn({ headers: forwarded }, '10.0.0.5')).toEqual({
      ip: '172.18.0.1',
      scheme: 'http',
      host: 'web:3000',
    });
  });

  it('believes a proxy on a public address once it is listed', () => {
    expect(visitorOn({ peer: '198.51.100.4', headers: forwarded }, '198.51.100.0/24').ip).toBe(
      '203.0.113.7',
    );
  });

  it('reads the forwarded addresses from the right, past trusted hops only', () => {
    const chain = { 'x-forwarded-for': '6.6.6.6, 203.0.113.7, 10.0.0.2' };

    expect(visitorOn({ headers: chain }).ip).toBe('203.0.113.7');
    // A visitor-made entry left of the first untrusted hop is never read.
    expect(visitorOn({ headers: { 'x-forwarded-for': '10.9.9.9, 203.0.113.7' } }).ip).toBe(
      '203.0.113.7',
    );
    // When every hop is trusted, the furthest one is the visitor.
    expect(visitorOn({ headers: { 'x-forwarded-for': '192.168.1.20, 10.0.0.2' } }).ip).toBe(
      '192.168.1.20',
    );
  });

  it('reads repeated forwarded headers as one list', () => {
    const repeated = { 'x-forwarded-for': ['6.6.6.6', '203.0.113.7, 10.0.0.2'] };

    expect(visitorOn({ headers: repeated }).ip).toBe('203.0.113.7');
  });

  it('is the peer when a trusted proxy sends no forwarded address', () => {
    expect(visitorOn({ headers: { host: 'web:3000' } }).ip).toBe('172.18.0.1');
  });

  it('is unknown when the forwarded address is not an IP address', () => {
    expect(visitorOn({ headers: { 'x-forwarded-for': 'pick-me, 10.0.0.2' } }).ip).toBe('unknown');
  });

  it('is unknown when web does not know the hop in front, whatever it claims', () => {
    expect(visitorOn({ peer: undefined, headers: forwarded }).ip).toBe('unknown');
  });

  it('takes the scheme and host the trusted proxy in front wrote: the last listed', () => {
    const listed = {
      'x-forwarded-proto': 'http, HTTPS',
      'x-forwarded-host': 'faked.example, docs.example.com',
      host: 'web:3000',
    };

    expect(visitorOn({ headers: listed })).toMatchObject({
      scheme: 'https',
      host: 'docs.example.com',
    });
  });

  it("uses its own scheme and Host when a trusted proxy sends none or a scheme it can't use", () => {
    expect(visitorOn({ encrypted: true, headers: { host: 'web:3000' } })).toMatchObject({
      scheme: 'https',
      host: 'web:3000',
    });
    expect(visitorOn({ headers: { 'x-forwarded-proto': 'gopher', host: 'web:3000' } }).scheme).toBe(
      'http',
    );
  });
});

describe('whether the visitor sent a session cookie', () => {
  it('counts the https cookie name only over https', () => {
    const headers = new Headers({ 'x-forwarded-proto': 'https' });

    expect(sentSessionCookie(headers, page, ['__Host-paperstack_session'])).toBe(true);
    expect(sentSessionCookie(headers, page, ['paperstack_session'])).toBe(false);
  });

  it('counts the plain cookie name only over http', () => {
    const headers = new Headers({ 'x-forwarded-proto': 'http' });

    expect(sentSessionCookie(headers, page, ['paperstack_session'])).toBe(true);
    expect(sentSessionCookie(headers, page, ['__Host-paperstack_session'])).toBe(false);
  });

  it('takes the scheme decided at the door, else from its own connection', () => {
    const forwarded = new Headers({ 'x-forwarded-proto': 'https' });
    expect(sentSessionCookie(forwarded, page, ['__Host-paperstack_session'])).toBe(true);

    const direct = new URL('https://paperstack.example/');
    expect(sentSessionCookie(new Headers(), direct, ['__Host-paperstack_session'])).toBe(true);
    expect(sentSessionCookie(new Headers(), page, ['paperstack_session'])).toBe(true);
  });
});

describe('the headers the proxy sends the api as the visitor', () => {
  it('passes on the cookie, the address, scheme and host decided at the door, and the request id', () => {
    const incoming = new Headers({
      cookie: 'paperstack_session=abc',
      'x-request-id': '1b9d6bcd-bbfd-4b2d-9b5d-ab8dfbbd4bed',
      'x-forwarded-for': '203.0.113.7',
      'x-forwarded-proto': 'https',
      'x-forwarded-host': 'docs.example.com',
      'user-agent': 'not passed',
    });

    expect(Object.fromEntries(headersForApi(incoming, page))).toEqual({
      cookie: 'paperstack_session=abc',
      'x-forwarded-for': '203.0.113.7',
      'x-forwarded-proto': 'https',
      'x-forwarded-host': 'docs.example.com',
      'x-request-id': '1b9d6bcd-bbfd-4b2d-9b5d-ab8dfbbd4bed',
    });
  });

  it('sets the scheme and host from its own incoming connection when they are missing', () => {
    const incoming = new Headers({ host: 'paperstack.lan:3000' });

    expect(Object.fromEntries(headersForApi(incoming, page))).toEqual({
      'x-forwarded-proto': 'http',
      'x-forwarded-host': 'paperstack.lan:3000',
    });
  });
});

describe('the address the visitor opened PaperStack on', () => {
  it('reads the scheme and host decided at the door', () => {
    const headers = new Headers({
      'x-forwarded-proto': 'https',
      'x-forwarded-host': 'docs.example.com',
      host: 'web:3000',
    });

    expect(visitorAddress(headers, page)).toBe('https://docs.example.com');
  });

  it('keeps a port and drops the one a scheme implies', () => {
    const lan = new Headers({
      'x-forwarded-proto': 'http',
      'x-forwarded-host': '192.168.1.20:3000',
    });
    const plain = new Headers({
      'x-forwarded-proto': 'https',
      'x-forwarded-host': 'Docs.Example.com:443',
    });

    expect(visitorAddress(lan, page)).toBe('http://192.168.1.20:3000');
    expect(visitorAddress(plain, page)).toBe('https://docs.example.com');
  });

  it('falls back to its own connection and Host header when nothing was forwarded', () => {
    const headers = new Headers({ host: 'paperstack.lan:8080' });

    expect(visitorAddress(headers, page)).toBe('http://paperstack.lan:8080');
    expect(visitorAddress(new Headers(), page)).toBe('http://paperstack.lan:3000');
  });
});
