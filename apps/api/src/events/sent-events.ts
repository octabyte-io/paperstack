import type { SentVersions } from '@octabyte-io/paperstack-plugin-sdk/manifest';

import { eventOfActivity } from './activity-events.js';
import { type EventCatalogue, eventsSent } from './event-catalogue.js';
import { eventCatalogue } from './event-shapes.js';

/**
 * The events this PaperStack sends: its catalogue of shapes and its activity → event list (the
 * event name each activity sends, `null` for none), with what follows from them (see
 * {@link eventsSent}). The worker reads stored events and plugins' manifests against it; a test
 * passes its own, as its recorder sends from its own.
 */
export class SentEvents {
  readonly sent: ReturnType<typeof eventsSent>;

  constructor(
    readonly catalogue: EventCatalogue = eventCatalogue,
    readonly sends: Readonly<Record<string, string | null>> = eventOfActivity,
  ) {
    this.sent = eventsSent(catalogue, sends);
  }

  /**
   * Each event name still sent, with its versions still sent (oldest first), the version a bare
   * manifest name hears on PaperStack `paperstackVersion`, and each replaced version's newer one:
   * what a plugin's manifest is checked against.
   */
  versionsByName(paperstackVersion: string): SentVersions {
    const major = Number(paperstackVersion.split('.')[0]);
    return Object.fromEntries(
      this.sent.names.flatMap((name) => {
        const versions = this.sent.versionsStillSent(name);
        const bare = this.sent.versionHeard(name, undefined, major);
        if (bare === undefined) return [];
        const replacedBy = Object.fromEntries(
          versions.flatMap((version) => {
            const newer = this.catalogue.at(name, version)?.replacedBy;
            return newer === undefined ? [] : [[version, newer]];
          }),
        );
        return [[name, { versions, bare, replacedBy }]];
      }),
    );
  }
}
