// Presentation only: never change the precision stored in reports.
export function formatNumber(value, unit = '', signed = false) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return 'N/A';
  const n = Math.abs(value) < 0.005 ? 0 : value;
  const formatted = new Intl.NumberFormat('en-US', {minimumFractionDigits: unit === 'ms' ? 2 : 0, maximumFractionDigits: unit === 'count' ? 0 : 2}).format(n);
  return `${signed && n > 0 ? '+' : ''}${formatted}${unit === '%' ? '%' : unit && unit !== 'count' ? ` ${unit}` : ''}`;
}

export const metricDefinitions = [
  ['avg','Average latency','ms'], ['min','Minimum latency','ms'], ['max','Maximum latency','ms'],
  ['p50','Median latency','ms'], ['p90','P90 latency','ms'], ['p95','P95 latency','ms'], ['p99','P99 latency','ms'],
  ['errorRate','Error rate','%'], ['completed','Completed requests','count'], ['rps','Average throughput','req/s'], ['elapsed','Elapsed time','s']
];
export const configurationDefinitions = [
  ['type','Test type',''], ['method','HTTP method',''], ['users','Virtual users','count'],
  ['duration','Configured duration','s'], ['rampUp','Ramp-up duration','s'], ['interval','Request interval','ms'], ['count','Configured request count','count']
];
export function comparisonValue(value, unit, difference = false) {
  if (typeof value === 'number') return formatNumber(value, difference && unit === '%' ? 'pp' : unit, difference);
  return value == null || value === '' ? 'N/A' : String(value);
}
export function reportsComparable(a, b) {
  const keys = ['url','method','users','duration','rampUp','interval','count'];
  return (a.type || 'controlled') === (b.type || 'controlled') && keys.every(k => (a.config?.[k] ?? null) === (b.config?.[k] ?? null));
}
export function configurationValue(report, key) {
  const type=report.type || 'controlled';
  if (key==='type') return type;
  if (['users','duration','rampUp'].includes(key) && type!=='controlled') return null;
  if (key==='interval' && type==='quick') return null;
  if (key==='count' && type==='controlled') return null;
  return report.config?.[key] ?? null;
}
// Treat small samples and changes below 5% as inconclusive; counts and throughput
// are intentionally never labelled as improvements or regressions.
export function latencyDirection(a, b, key, first, second, completedA, completedB) {
  if (!['avg','min','max','p50','p90','p95','p99'].includes(key) || !reportsComparable(a,b) || !Number.isFinite(completedA) || !Number.isFinite(completedB) || completedA < 100 || completedB < 100 || !Number.isFinite(first) || !Number.isFinite(second) || first <= 0 || Math.abs((second-first)/first) < 0.05) return null;
  return second < first ? 'lower' : 'higher';
}
