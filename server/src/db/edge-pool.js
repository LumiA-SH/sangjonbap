import pg from 'pg';
import {requestMetrics, timed, withMetrics} from '../shared/performance.js';

// pg.Pool.query uses callbacks, explicit transactions use promises.
class EdgeClient extends pg.Client {
    query(...args) {
        const stats = requestMetrics();
        if (!stats) return super.query(...args);
        stats.sql++;
        const callback = args.at(-1);
        if (typeof callback !== 'function') return timed('sqlMs', () => super.query(...args));
        const start = performance.now();
        args[args.length - 1] = (...result) => {
            stats.sqlMs += performance.now() - start;
            callback(...result);
        };
        return super.query(...args);
    }
}

class EdgePool extends pg.Pool {
    connect(callback) {
        const stats = requestMetrics();
        // A queued callback can be invoked by the previous borrower's release.
        // Restore the waiting request's context, including unsampled requests.
        if (!stats) {
            if (!callback) return super.connect();
            return super.connect((...args) => withMetrics(undefined, () => callback(...args)));
        }
        const start = performance.now();
        const full = this.totalCount >= this.options.max;
        const opening = !full && !this.idleCount;
        stats.waiting = Math.max(stats.waiting, this.waitingCount + Number(full && !this.idleCount));
        const acquired = () => {
            const elapsed = performance.now() - start;
            stats.acquireMs += elapsed;
            if (opening) {
                stats.newConnections++;
                stats.connectMs += elapsed;
            }
        };
        if (!callback) return super.connect().finally(acquired);
        return super.connect((...result) => {
            acquired();
            withMetrics(stats, () => callback(...result));
        });
    }
}

// Separate from the unchanged local pool/TLS settings. Connections are lazy.
export function createEdgePool(config) {
    const url = new URL(config.databaseUrl);
    for (const key of ['ssl','sslmode','sslcert','sslkey','sslrootcert']) url.searchParams.delete(key);
    const pool = new EdgePool({
        Client: EdgeClient,
        connectionString: url.toString(),
        max: config.poolMax ?? 1,
        idleTimeoutMillis: config.poolIdleMs ?? 5000,
        connectionTimeoutMillis: 10000,
        statement_timeout: 10000,
        ssl:{rejectUnauthorized:true,...(config.databaseCa ? {ca:config.databaseCa} : {})}});
    pool.on('error', () => console.error('Edge database pool connection failed'));
    return pool;
}
