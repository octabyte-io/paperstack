import { describe, expect, it } from 'vitest';
import {
  type AuditEntry,
  doerName,
  entrySentence,
  entryTitle,
  fromText,
  subjectWord,
  toTheSecond,
} from './audit-entry';

const daniel = {
  kind: 'person' as const,
  userId: '0190a1b2-c3d4-7e5f-8a9b-000000000001',
  name: 'Daniel Reyes',
  email: 'daniel@harborpine.example',
  pluginName: null,
  pluginVersion: null,
};
const system = {
  kind: 'system' as const,
  userId: null,
  name: null,
  email: null,
  pluginName: null,
  pluginVersion: null,
};
const notSignedIn = {
  kind: 'not_signed_in' as const,
  userId: null,
  name: null,
  email: null,
  pluginName: null,
  pluginVersion: null,
};

const entry = (changes: Partial<AuditEntry> = {}): AuditEntry => ({
  id: '0190a1b2-c3d4-7e5f-8a9b-0000000000a1',
  happenedAt: '2026-10-17T15:38:12.000Z',
  activity: 'document.edited',
  doer: daniel,
  subject: { kind: 'document', id: 'd1', name: 'Lease 2026 – Pier 4.pdf' },
  details: {},
  causedBy: null,
  startedCount: 0,
  ip: '203.0.113.5',
  userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:131.0) Gecko/20100101 Firefox/131.0',
  browser: 'Firefox',
  os: 'Windows',
  accessToken: null,
  throughPlugin: null,
  fromCommandLine: false,
  ...changes,
});

describe('an audit entry in words', () => {
  it('names the doer by the name saved with the entry, or as System or Not signed in', () => {
    expect(doerName(daniel)).toBe('Daniel Reyes');
    expect(doerName(system)).toBe('System');
    expect(doerName(notSignedIn)).toBe('Not signed in');
  });

  it('says who did what in one sentence, for the first line of a row on a phone', () => {
    expect(entrySentence(entry())).toBe('Daniel Reyes edited a document’s details');
    expect(entrySentence(entry({ activity: 'trash.cleaned_up', doer: system }))).toBe(
      'System cleaned up the trash',
    );
    expect(entrySentence(entry({ activity: 'user.sign_in_failed', doer: notSignedIn }))).toBe(
      'Someone not signed in failed to sign in',
    );
    expect(entrySentence(entry({ activity: 'plugin.enabled' }))).toBe(
      'Daniel Reyes turned on a plugin',
    );
    expect(entrySentence(entry({ activity: 'plugin.version_changed', doer: system }))).toBe(
      'System took in a new plugin version',
    );
    expect(entrySentence(entry({ activity: 'plugin.scopes_approved' }))).toBe(
      'Daniel Reyes approved a plugin’s new scopes',
    );
    expect(entrySentence(entry({ activity: 'plugin.scopes_dropped', doer: system }))).toBe(
      'System dropped the scopes a plugin no longer asks for',
    );
  });

  it('says System read the words in a version, or couldn’t, naming the version', () => {
    const textRead = (state: string) =>
      entry({ activity: 'version.text_read', doer: system, details: { version: 2, state } });

    expect(entrySentence(textRead('read'))).toBe('System read the words in version 2');
    expect(entryTitle(textRead('read'))).toBe('Read the words in version 2');
    expect(entrySentence(textRead('failed'))).toBe('System couldn’t read the words in version 2');
    expect(entryTitle(textRead('failed'))).toBe('Couldn’t read the words in version 2');
    expect(entryTitle(entry({ activity: 'version.text_read', doer: system }))).toBe(
      'Read the words in a version',
    );
  });

  it('titles any other entry by its activity', () => {
    expect(entryTitle(entry())).toBe('Edited a document’s details');
  });

  it('says who ran which call of which plugin on which document for a plugin call', () => {
    const callRun = entry({
      activity: 'plugin.call_run',
      doer: { ...daniel, name: 'Omar Ali' },
      subject: { kind: 'document', id: 'd1', name: 'Invoice.pdf' },
      details: {
        plugin: 'auto-tag',
        pluginName: 'Auto-tag by file type',
        call: 'retag',
        label: 'Re-tag',
      },
    });

    expect(entrySentence(callRun)).toBe(
      'Omar Ali ran Re-tag of Auto-tag by file type on Invoice.pdf',
    );
  });

  it('names no document for a settings call, whose entry is about the plugin', () => {
    const callRun = entry({
      activity: 'plugin.call_run',
      doer: { ...daniel, name: 'Omar Ali' },
      subject: { kind: 'plugin', id: 'auto-tag', name: 'Auto-tag' },
      details: {
        plugin: 'auto-tag',
        pluginName: 'Auto-tag',
        call: 'clear-history',
        label: 'Clear history',
      },
    });

    expect(entrySentence(callRun)).toBe('Omar Ali ran Clear history of Auto-tag');
  });

  it('says who ran which list action of which plugin on how many documents', () => {
    const listActionRun = (documents: number) =>
      entry({
        activity: 'plugin.list_action_run',
        doer: { ...daniel, name: 'Sam Wu' },
        subject: { kind: 'plugin', id: 'auto-tag', name: 'Auto-tag by file type' },
        details: {
          plugin: 'auto-tag',
          pluginName: 'Auto-tag by file type',
          action: 'retag-many',
          label: 'Re-tag',
          job: 'tag-existing',
          run: '0193a6f2-9f41-7a7e-8d42-6f8b1e5a7c91',
          documents,
        },
      });

    expect(entrySentence(listActionRun(20))).toBe(
      'Sam Wu ran Re-tag of Auto-tag by file type on 20 documents',
    );
    expect(entrySentence(listActionRun(1))).toBe(
      'Sam Wu ran Re-tag of Auto-tag by file type on 1 document',
    );
  });

  it('says where it came from as the IP and the browser on its system', () => {
    expect(fromText(entry())).toBe('203.0.113.5 · Firefox on Windows');
    expect(fromText(entry({ browser: null }))).toBe('203.0.113.5 · Windows');
    expect(fromText(entry({ browser: null, os: null }))).toBe('203.0.113.5 · Unknown browser');
    expect(fromText(entry({ userAgent: null, browser: null, os: null }))).toBe('203.0.113.5');
  });

  it('says nothing came from a browser when the entry has no IP or browser, as for System', () => {
    expect(
      fromText(entry({ doer: system, ip: null, userAgent: null, browser: null, os: null })),
    ).toBe('—');
  });

  it('names the kind of thing it happened to', () => {
    expect(subjectWord('document')).toBe('Document');
    expect(subjectWord('option')).toBe('Option');
    expect(subjectWord('access_token')).toBe('Access token');
    expect(subjectWord('person')).toBe('Person');
    expect(subjectWord('organization')).toBe('Organization');
    expect(subjectWord('plugin')).toBe('Plugin');
  });

  it('gives the full time to the second, in the viewer’s locale and time zone', () => {
    expect(
      toTheSecond('2026-10-17T15:38:12.000Z', { locale: 'en-US', timeZone: 'Europe/London' }),
    ).toBe('Oct 17, 2026, 4:38:12 PM');
    expect(
      toTheSecond('2026-10-17T15:38:12.000Z', { locale: 'en-GB', timeZone: 'Asia/Karachi' }),
    ).toBe('17 Oct 2026, 20:38:12');
  });
});
