import 'dotenv/config';
import { readFile, readdir } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { createPool, transaction } from '../src/configs/postgres.js';

export async function migrate(pool) {
    const directory = new URL('../../../supabase/migrations/', import.meta.url);
    await transaction(pool, async client => {
        await client.query("SELECT pg_advisory_xact_lock(hashtext('movie-schema-migration'))");
        await client.query('CREATE TABLE IF NOT EXISTS public.movie_schema_migrations (name text PRIMARY KEY, checksum text NOT NULL)');
        for (const name of (await readdir(directory)).filter(name => name.endsWith('.sql')).sort()) {
            const sql = await readFile(new URL(name, directory), 'utf8');
            const checksum = createHash('sha256').update(sql).digest('hex');
            const existing = (await client.query('SELECT checksum FROM public.movie_schema_migrations WHERE name=$1', [name])).rows[0];
            if (existing && existing.checksum !== checksum) throw new Error(`Applied migration changed: ${name}`);
            if (existing) continue;
            await client.query(sql);
            await client.query('INSERT INTO public.movie_schema_migrations(name,checksum) VALUES ($1,$2)', [name,checksum]);
        }
    });
}

export async function migrationStatus(pool) {
    const directory = new URL('../../../supabase/migrations/', import.meta.url);
    const exists = (await pool.query("SELECT to_regclass('public.movie_schema_migrations') AS name")).rows[0].name;
    const applied = exists ? (await pool.query('SELECT name,checksum FROM public.movie_schema_migrations ORDER BY name')).rows : [];
    const result = [];
    for (const name of (await readdir(directory)).filter(name => name.endsWith('.sql')).sort()) {
        const checksum = createHash('sha256').update(await readFile(new URL(name, directory), 'utf8')).digest('hex');
        const previous = applied.find(row => row.name === name);
        result.push({ name, status: !previous ? 'pending' : previous.checksum === checksum ? 'applied' : 'checksum_mismatch' });
    }
    for (const row of applied) if (!result.some(item => item.name === row.name)) result.push({ name: row.name, status: 'missing_local_file' });
    return result;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
    let pool;
    try {
        if (!process.env.MIGRATION_DATABASE_URL) throw new Error('MIGRATION_DATABASE_URL is required in apps/api/.env');
        pool = createPool({ ...process.env, DATABASE_URL: process.env.MIGRATION_DATABASE_URL });
        if (process.argv.includes('--status')) {
            const rows = await migrationStatus(pool);
            console.table(rows);
            if (rows.some(row => ['checksum_mismatch', 'missing_local_file'].includes(row.status))) process.exitCode = 1;
        } else { await migrate(pool); console.log('Database migrations applied'); }
    }
    catch { console.error('Migration failed; inspect migration history and connection configuration'); process.exitCode=1; }
    finally { if (pool) await pool.end(); }
}
