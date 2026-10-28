import { readFile } from 'node:fs/promises';
import { isDeepStrictEqual } from 'node:util';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

// Input: normalized exports in the SAME source shape on both sides, not raw SQL rows.
// Object key order is irrelevant; array order, types, missing fields and nulls matter.
const collections = ['movies', 'shows', 'bookings', 'users', 'favorites'];

function recordKey(record, collection) {
  if (!record || typeof record !== 'object' || Array.isArray(record)) throw new Error(`Invalid record in ${collection}`);
  if (collection === 'favorites') {
    if (typeof record.userId !== 'string' || typeof record.movieId !== 'string') throw new Error('Invalid favorite key');
    return JSON.stringify([record.userId, record.movieId]);
  }
  const id = typeof record._id === 'string' ? record._id : record._id?.$oid;
  if (typeof id !== 'string' || !id) throw new Error(`Missing ID in ${collection}`);
  return id;
}

function index(records, collection) {
  if (!Array.isArray(records)) throw new Error(`Missing collection: ${collection}`);
  const result = new Map();
  for (const record of records) {
    const id = recordKey(record, collection);
    if (result.has(id)) throw new Error(`Duplicate ID in ${collection}`);
    result.set(id, record);
  }
  return result;
}

export function verifySnapshots(source, target) {
  const report = [];
  for (const collection of collections) {
    const left = index(source[collection], collection);
    const right = index(target[collection], collection);
    let missing = 0;
    let changed = 0;
    let extra = 0;
    for (const [id, value] of left) {
      if (!right.has(id)) missing++;
      else if (!isDeepStrictEqual(value, right.get(id))) changed++;
    }
    for (const id of right.keys()) if (!left.has(id)) extra++;
    report.push({ collection, sourceCount: left.size, targetCount: right.size, missing, extra, changed });
  }
  return { passed: report.every(row => row.missing + row.extra + row.changed === 0), collections: report };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const [, , sourcePath, targetPath] = process.argv;
    if (!sourcePath || !targetPath) throw new Error('Usage: node scripts/migration/verify-snapshot.mjs source.json target.json');
    const [source, target] = await Promise.all([sourcePath, targetPath].map(async file => JSON.parse(await readFile(file, 'utf8'))));
    const result = verifySnapshots(source, target);
    console.log(JSON.stringify(result, null, 2));
    if (!result.passed) process.exitCode = 1;
  } catch (error) { console.error(error.message); process.exitCode = 1; }
}
