import {AsyncLocalStorage} from 'node:async_hooks';

const requests = new AsyncLocalStorage();
export const withMetrics = (stats, work) => requests.run(stats, work);
export const requestMetrics = () => requests.getStore();

export async function timed(field, work) {
    const stats = requestMetrics();
    if (!stats) return work();
    const start = performance.now();
    try {
        return await work();
    } finally {
        stats[field] += performance.now() - start;
    }
}

// Never log URLs, bodies, headers, SQL or identifiers, even on failure.
export function performanceMiddleware(env) {
    const rate = Number(env.EDGE_PERF_SAMPLE_RATE ?? 0.05);
    const region = /^[a-z]+-[a-z]+-\d$/.test(env.SB_REGION) ? env.SB_REGION : 'unknown';
    let firstRequest = true;
    return (req, res, next) => {
        if (!(rate > 0) || req.method === 'OPTIONS') return next();
        const first = firstRequest;
        firstRequest = false;
        const admin = req.path.startsWith('/api/admin/');
        const feed = req.path === '/api/public/system-feed';
        // Include the first admin read on a cold instance, without logging its URL.
        if (!(first && admin && req.method === 'GET') && Math.random() >= rate) return next();
        const start = performance.now();
        const stats = {sql: 0, sqlMs: 0, acquireMs: 0, newConnections: 0, connectMs: 0, waiting: 0, authMs: 0, externalMs: 0};
        res.once('finish', () => {
            const entry = {type: 'api_perf', region, first, admin, feed, status: res.statusCode, totalMs: Math.round(performance.now() - start)};
            for (const [name, value] of Object.entries(stats)) entry[name] = Math.round(value);
            console.log(JSON.stringify(entry));
        });
        requests.run(stats, next);
    };
}
