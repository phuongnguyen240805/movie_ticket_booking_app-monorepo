import pg from 'pg';

export function createPool(env = process.env) {
    if (!env.DATABASE_URL) throw new Error('DATABASE_URL is required; configure PostgreSQL before starting the API');
    let uri;
    try {uri=new URL(env.DATABASE_URL);} catch {throw new Error('Invalid DATABASE_URL format');}
    if(!['postgres:','postgresql:'].includes(uri.protocol)||!uri.hostname)throw new Error('DATABASE_URL must be a PostgreSQL connection URI');
    // Admin pages aggregate catalog data; allow enough concurrent mobile/web reads
    // for Supabase's session pooler while keeping the upper bound explicit.
    const max=Number(env.DB_POOL_MAX||10);
    if(!Number.isInteger(max)||max<1||max>20)throw new Error('DB_POOL_MAX must be an integer between 1 and 20');
    const local = ['localhost', '127.0.0.1', '::1', '[::1]'].includes(uri.hostname);
    // Do not let URL sslmode silently override certificate verification.
    for (const key of ['sslmode', 'sslcert', 'sslkey', 'sslrootcert']) uri.searchParams.delete(key);
    const pool=new pg.Pool({
        connectionString: uri.toString(),
        max,
        connectionTimeoutMillis: 10_000,
        idleTimeoutMillis: 30_000,
        statement_timeout: 15_000,
        ssl: local ? false : { rejectUnauthorized: true, ...(env.DB_CA_CERT ? { ca: env.DB_CA_CERT.replaceAll('\\n', '\n') } : {}) },
    });
    pool.on('error',()=>console.error('PostgreSQL idle connection failed'));
    return pool;
}

export async function transaction(pool, action) {
    const client = await pool.connect();
    try {
        await client.query('BEGIN');
        const result = await action(client);
        await client.query('COMMIT');
        return result;
    } catch (error) {
        await client.query('ROLLBACK');
        throw error;
    } finally { client.release(); }
}
