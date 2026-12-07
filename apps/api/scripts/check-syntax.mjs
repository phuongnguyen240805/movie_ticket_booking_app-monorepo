import { readdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

let count = 0;
async function check(directory) {
    for (const entry of await readdir(directory, { withFileTypes: true })) {
        const target = new URL(entry.name + (entry.isDirectory() ? '/' : ''), directory);
        if (entry.isDirectory()) await check(target);
        else if (/\.(js|mjs)$/.test(entry.name)) {
            const result = spawnSync(process.execPath, ['--check', fileURLToPath(target)], { stdio: 'inherit' });
            if (result.error) throw result.error;
            if (result.status !== 0) process.exit(result.status || 1);
            count++;
        }
    }
}
await check(new URL('../src/', import.meta.url));
await check(new URL('./', import.meta.url));
console.log(`API JavaScript syntax passed (${count} modules). No compilation required; start runs src/index.js.`);
