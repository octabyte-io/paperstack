import type { ApiImageApp } from '@paperstack/error-reports';
import {
  collectDefaultMetrics,
  Counter,
  Gauge,
  type GaugeConfiguration,
  Histogram,
  Registry,
} from 'prom-client';

/**
 * The only labels a `paperstack_` metric may carry (ADR 0144): never an id, a real path, a file
 * name, a title, a tag, an email or IP address, or an error message.
 */
export const metricLabels = [
  'app',
  'version',
  'method',
  'route',
  'status',
  'queue',
  'state',
  'outcome',
  'plugin',
] as const;

/** A label a `paperstack_` metric may carry. */
type MetricLabel = (typeof metricLabels)[number];

/**
 * The labels prom-client's own Node and process metrics carry (the heap space, the kind of
 * garbage collection, the kind of resource, Node's version parts): fixed by prom-client, never an id.
 */
export const defaultMetricLabels = ['space', 'kind', 'type', 'major', 'minor', 'patch'] as const;

/** What a `paperstack_` metric is made from: its name, help and allowed labels. */
interface OurMetric<Label extends MetricLabel> {
  name: `paperstack_${string}`;
  help: string;
  labelNames: readonly Label[];
}

/**
 * One app's metrics (ADR 0144), in a registry of its own: prom-client's Node and process defaults
 * and `paperstack_build_info{app, version}` = 1. Each metric added through it is named
 * `paperstack_…` and carries only allowed labels.
 */
export class Metrics {
  readonly registry = new Registry();

  constructor(app: ApiImageApp, version: string) {
    collectDefaultMetrics({ register: this.registry });
    this.gauge({
      name: 'paperstack_build_info',
      help: 'Always 1, labelled with the app and the PaperStack version running.',
      labelNames: ['app', 'version'],
    }).set({ app, version }, 1);
  }

  /** A counter in this registry. */
  counter<Label extends MetricLabel>(metric: OurMetric<Label>): Counter<Label> {
    return new Counter({ ...metric, registers: [this.registry] });
  }

  /** A gauge in this registry; `collect` reads its value on each scrape. */
  gauge<Label extends MetricLabel>(
    metric: OurMetric<Label> & Pick<GaugeConfiguration<Label>, 'collect'>,
  ): Gauge<Label> {
    return new Gauge({ ...metric, registers: [this.registry] });
  }

  /** A histogram in this registry, with its `buckets` in seconds. */
  histogram<Label extends MetricLabel>(
    metric: OurMetric<Label> & { buckets: number[] },
  ): Histogram<Label> {
    return new Histogram({
      ...metric,
      registers: [this.registry],
    });
  }
}
