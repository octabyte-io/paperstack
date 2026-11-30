import { Injectable, type OnApplicationBootstrap, SetMetadata } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { type Route, RouteList } from '../api-pattern/routes.js';
import type { Activity } from './activities.js';

// Every endpoint that changes something, and every download, says what it records in the audit
// log (see the ADR on audit entries being written by the services): `@Records()` naming its
// activities, or `@RecordsNothing()`. The api refuses to start while one has neither. The label
// only reminds; the recording walk checks that exactly those entries are written.

const recordsKey = 'paperstack:records';

/**
 * Whether the endpoint `route` (`PATCH /api/v1/tags/:id`) must say what it records: it changes
 * something (POST, PATCH, PUT or DELETE, public ones included), or it is a download.
 */
export const needsRecordingLabel = (route: string): boolean =>
  /^(POST|PATCH|PUT|DELETE) /u.test(route) || /^GET \S*\/download$/u.test(route);

/** Names the activities an endpoint records when it succeeds. */
export const Records = (...activities: [Activity, ...Activity[]]) =>
  SetMetadata(recordsKey, activities);

/** Says that an endpoint which changes something, or a download, records nothing. */
export const RecordsNothing = () => SetMetadata(recordsKey, []);

/**
 * What each endpoint's label says it records. When the api starts, it walks every route and
 * refuses to start, naming each one, while an endpoint that needs a label has none.
 */
@Injectable()
export class RecordingLabels implements OnApplicationBootstrap {
  constructor(
    private readonly routes: RouteList,
    private readonly reflector: Reflector,
  ) {}

  onApplicationBootstrap(): void {
    const unlabelled = this.routes
      .all()
      .filter(({ route, targets }) => needsRecordingLabel(route) && !this.labelOf(targets))
      .map(({ route, name }) => `${route} (${name})`);
    if (unlabelled.length > 0) {
      throw new Error(
        'Every endpoint that changes something, and every download, needs @Records() or ' +
          `@RecordsNothing(): ${unlabelled.join(', ')}`,
      );
    }
  }

  /**
   * The activities each labelled endpoint records, by `METHOD /path` as the router answers it (an
   * empty list for "records nothing"); endpoints without a label are left out.
   */
  byRoute(): Map<string, readonly Activity[]> {
    return new Map(
      this.routes.all().flatMap(({ route, targets }) => {
        const label = this.labelOf(targets);
        return label ? [[route, label] as const] : [];
      }),
    );
  }

  private labelOf(targets: Route['targets']): readonly Activity[] | undefined {
    return this.reflector.getAllAndOverride<Activity[] | undefined>(recordsKey, targets);
  }
}
