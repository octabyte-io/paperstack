import { defaultMetricLabels, metricLabels } from '../metrics/metrics.js';
import type { Line } from './captured-lines.js';

/** One series of a scrape: its metric name, its labels and its value. */
export interface Series {
  name: string;
  labels: Record<string, string>;
  value: number;
}

const seriesLine = /^([a-zA-Z_:][\w:]*)(?:\{(.*)\})? (\S+)$/;
const labelPair = /(\w+)="((?:[^"\\]|\\.)*)"/g;

/** Every series in Prometheus's text format `text`, in order (comment lines left out). */
export function seriesIn(text: string): Series[] {
  return text.split('\n').flatMap((line) => {
    const found = seriesLine.exec(line);
    if (!found || line.startsWith('#')) return [];
    const labels = Object.fromEntries(
      [...(found[2] ?? '').matchAll(labelPair)].map(([, label = '', value = '']) => [label, value]),
    );
    return [{ name: found[1] ?? '', labels, value: Number(found[3]) }];
  });
}

/** The value of the one series named `name` with exactly `labels` among its labels, if any. */
export function valueOf(text: string, name: string, labels: Record<string, string> = {}) {
  return seriesIn(text).find(
    (series) =>
      series.name === name &&
      Object.entries(labels).every(([label, value]) => series.labels[label] === value),
  )?.value;
}

/** A histogram's bucket bound: every histogram carries it, whatever its other labels. */
const bucketLabel = 'le';

const uuid = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;
const email = /[^\s@]+@[^\s@]+/;
const ipv4 = /\b\d{1,3}(?:\.\d{1,3}){3}\b/;

/** Whether a `route` value is `unmatched` or a pattern: no segment is a bare number or an id. */
const isRoutePattern = (route: string) =>
  route === 'unmatched' ||
  (route.startsWith('/') && route.split('/').every((segment) => !/^\d+$/.test(segment)));

/** What is wrong with one label of a series, if anything. */
function labelProblem(name: string, label: string, value: string): string | undefined {
  const ours = name.startsWith('paperstack_');
  const allowed: readonly string[] = ours
    ? [...metricLabels, bucketLabel]
    : [...metricLabels, bucketLabel, ...defaultMetricLabels];
  if (!allowed.includes(label)) return `${name}: label ${label} is not allowed`;
  if (uuid.test(value) || email.test(value) || ipv4.test(value)) {
    return `${name}: ${label}="${value}" holds an id`;
  }
  const realPath = label === 'route' ? !isRoutePattern(value) : value.includes('/');
  return realPath ? `${name}: ${label}="${value}" holds a real path` : undefined;
}

/**
 * Every problem with the series in `text` (ADR 0144): a label outside the allow-list (prom-client's
 * own Node and process series may also carry its few fixed labels, never ours), a value holding an
 * id, email or IP address, or a real path. Empty when every series keeps to the rules.
 */
export function seriesProblems(text: string): string[] {
  const problems = seriesIn(text).flatMap(({ name, labels }) =>
    Object.entries(labels).flatMap(([label, value]) => labelProblem(name, label, value) ?? []),
  );
  return [...new Set(problems)];
}

/** The metrics address named by the newest "Metrics on: port <n>" line in `lines`. */
export function newestMetricsUrl(lines: Line[]): string {
  const line = lines.filter((each) => each.context === 'Metrics').at(-1);
  const port = /^Metrics on: port (\d+), /.exec(String(line?.message))?.[1];
  if (port === undefined) throw new Error('No "Metrics on" line was written.');
  return `http://127.0.0.1:${port}/metrics`;
}
