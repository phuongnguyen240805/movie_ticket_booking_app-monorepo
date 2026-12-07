import 'dotenv/config';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { createPool } from '../src/configs/postgres.js';
import { snapshotCommand } from './snapshot.mjs';

if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
    const [command,inputArgument,outputArgument]=process.argv.slice(2);
    // pnpm --filter changes cwd to apps/api; file arguments stay relative to the caller.
    const caller=process.env.INIT_CWD||process.cwd();
    const input=inputArgument?path.resolve(caller,inputArgument):undefined;
    const output=outputArgument?path.resolve(caller,outputArgument):undefined;
    const pool=command==='dry-run'?null:createPool({...process.env,DATABASE_URL:process.env.MIGRATION_DATABASE_URL});
    try {console.log(JSON.stringify(await snapshotCommand(pool,command,input,output)||{exported:true}));}
    catch(error){console.error(`Data migration failed: ${error.message}`);process.exitCode=1;}
    finally {if(pool)await pool.end();}
}
