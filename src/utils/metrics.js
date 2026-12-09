/**
 * In-process operational metrics: request counts by route template and status
 * class, and latency summaries. Route templates (e.g. /api/records/:id) are
 * used instead of raw URLs so IDs never create unbounded label cardinality.
 * Counters reset when the process restarts.
 */
const startedAt = Date.now();
let templates = [];

/**
 * Registers the application's route templates. Resolving the template from the
 * request path (rather than from Express's req.route/req.baseUrl, which are
 * reset when a handler passes an error on) attributes error responses correctly.
 */
function setRouteTemplates(list) {
  templates = list.map(({ method, template }) => ({
    method,
    template,
    regex: new RegExp("^" + template.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/:[A-Za-z_]+/g, "[^/]+") + "/?$"),
    literal: !template.includes(":"),
  }))
    // Literal paths win over parameterised ones (e.g. /records/export vs /records/:id).
    .sort((a, b) => Number(b.literal) - Number(a.literal));
}

function templateFor(method, path) {
  const match = templates.find((t) => t.method === method && t.regex.test(path));
  return match ? match.template : "(unmatched)";
}
const routes = new Map();
const LATENCY_SAMPLES = 512;

function observe({ method, route, status, durationMs }) {
  const key = `${method} ${route}`;
  if (!routes.has(key)) routes.set(key, { count: 0, byStatusClass: {}, latencies: [] });
  const entry = routes.get(key);
  entry.count++;
  const cls = `${Math.floor(status / 100)}xx`;
  entry.byStatusClass[cls] = (entry.byStatusClass[cls] || 0) + 1;
  entry.latencies.push(durationMs);
  if (entry.latencies.length > LATENCY_SAMPLES) entry.latencies.shift();
}

function percentile(sorted, p) {
  if (!sorted.length) return null;
  return sorted[Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length))];
}

function snapshot() {
  const out = {};
  let total = 0;
  for (const [key, e] of [...routes.entries()].sort(([a], [b]) => (a < b ? -1 : 1))) {
    const sorted = [...e.latencies].sort((a, b) => a - b);
    total += e.count;
    out[key] = { count: e.count, byStatusClass: e.byStatusClass, latencyMs: { p50: percentile(sorted, 50), p95: percentile(sorted, 95), max: sorted.at(-1) ?? null } };
  }
  return {
    uptimeSeconds: Math.floor((Date.now() - startedAt) / 1000),
    memory: { rssBytes: process.memoryUsage().rss, heapUsedBytes: process.memoryUsage().heapUsed },
    requests: { total, routes: out },
  };
}

function reset() {
  routes.clear();
}

module.exports = { observe, snapshot, reset, setRouteTemplates, templateFor };
