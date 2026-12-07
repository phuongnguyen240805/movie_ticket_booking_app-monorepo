import { readFile,writeFile } from 'node:fs/promises';
import { transaction } from '../src/configs/postgres.js';
import { minorUnits } from '../src/repositories/postgres.js';
import { verifySnapshots } from '../../../scripts/migration/verify-snapshot.mjs';

// Canonical source format is ordinary JSON: ObjectIds as strings, Dates as ISO strings.
export function validateSnapshot(snapshot) {
    verifySnapshots(snapshot,snapshot); // Required collections, record IDs and duplicate checks.
    const ids=key=>new Set(snapshot[key].map(row=>row._id));
    const movies=ids('movies'),users=ids('users'),shows=ids('shows');
    for(const group of ['movies','users','shows','bookings'])for(const row of snapshot[group])if(typeof row._id!=='string')throw new Error('Normalize source IDs to strings before importing');
    const seen=new Set();
    for(const s of snapshot.shows){
        if(!movies.has(s.movie)||!Number.isFinite(Date.parse(s.showDateTime)))throw new Error('Invalid show relationship or timestamp');
        minorUnits(s.showPrice);
        const key=JSON.stringify([s.movie,new Date(s.showDateTime).toISOString()]);
        if(seen.has(key))throw new Error('Duplicate movie/show time requires source reconciliation');seen.add(key);
    }
    const occupied=new Map();
    for(const b of snapshot.bookings){
        if(!users.has(b.user)||!shows.has(b.show)||!Number.isFinite(Date.parse(b.createdAt))||!Number.isFinite(Date.parse(b.updatedAt)))throw new Error('Invalid booking relationship or timestamp');
        minorUnits(b.amount);
        if(!Array.isArray(b.bookedSeats)||!b.bookedSeats.length||new Set(b.bookedSeats).size!==b.bookedSeats.length||b.bookedSeats.some(s=>typeof s!=='string'))throw new Error('Invalid booking seats');
        if(!b.isPaid&&!snapshot.checkoutSessions?.[b._id])throw new Error('Pending booking requires Stripe session inventory before import');
        for(const seat of b.bookedSeats){const key=JSON.stringify([b.show,seat]);if(occupied.has(key))throw new Error('Multiple source bookings occupy the same seat');occupied.set(key,b.user);}
    }
    for(const s of snapshot.shows){
        for(const [seat,owner]of Object.entries(s.occupiedSeats||{}))if(occupied.get(JSON.stringify([s._id,seat]))!==owner)throw new Error('Orphan or inconsistent occupied seat');
        for(const b of snapshot.bookings.filter(b=>b.show===s._id))for(const seat of b.bookedSeats)if(s.occupiedSeats?.[seat]!==b.user)throw new Error('Booking seat is missing from occupiedSeats');
    }
    for(const f of snapshot.favorites)if(!users.has(f.userId)||!movies.has(f.movieId))throw new Error('Favorite references missing user/movie');
    return snapshot;
}

export async function importSnapshot(pool,snapshot) {
    validateSnapshot(snapshot);
    return transaction(pool,async c=>{
        await c.query("SELECT pg_advisory_xact_lock(hashtext('movie-data-import'))");
        // Resume is safe only for the exact same immutable snapshot. Never overwrite active data.
        for(const u of snapshot.users) {
            const found=(await c.query('SELECT profile FROM cinema.users WHERE id=$1',[u._id])).rows[0];
            if(found&&JSON.stringify(found.profile)!==JSON.stringify(JSON.parse(JSON.stringify(u)))) {
                // JSONB key order differs; deep comparison is done by the roundtrip verifier below.
                if(!verifySnapshots({...snapshot,users:[u]},{...snapshot,users:[found.profile]}).passed)throw new Error('Existing user differs from import source');
            }
            await c.query('INSERT INTO cinema.users(id,profile) VALUES($1,$2) ON CONFLICT DO NOTHING',[u._id,u]);
        }
        for(const m of snapshot.movies)await c.query('INSERT INTO cinema.movies(id,data) VALUES($1,$2) ON CONFLICT DO NOTHING',[m._id,m]);
        for(const s of snapshot.shows)await c.query('INSERT INTO cinema.shows(id,movie_id,starts_at,price_minor,legacy) VALUES($1,$2,$3,$4,$5) ON CONFLICT DO NOTHING',[s._id,s.movie,s.showDateTime,minorUnits(s.showPrice),s]);
        for(const b of snapshot.bookings){
            const session=snapshot.checkoutSessions?.[b._id];
            const expires=session?.expires_at?new Date(session.expires_at*1000):new Date(Date.parse(b.createdAt)+31*60_000);
            await c.query(`INSERT INTO cinema.bookings(id,user_id,show_id,amount_minor,status,hold_expires_at,checkout_url,stripe_session_id,stripe_payment_id,created_at,updated_at,legacy)
              VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) ON CONFLICT DO NOTHING`,[b._id,b.user,b.show,minorUnits(b.amount),b.isPaid?'paid':'pending',expires,b.paymentLink||null,session?.id||null,session?.payment_intent||null,b.createdAt,b.updatedAt,b]);
            for(const seat of b.bookedSeats){
                await c.query('INSERT INTO cinema.booking_seats(booking_id,seat_code) VALUES($1,$2) ON CONFLICT DO NOTHING',[b._id,seat]);
                const reservation=(await c.query('SELECT booking_id FROM cinema.seat_reservations WHERE show_id=$1 AND seat_code=$2',[b.show,seat])).rows[0];
                if(reservation&&reservation.booking_id!==b._id)throw new Error('Existing seat reservation conflicts with snapshot');
                await c.query('INSERT INTO cinema.seat_reservations(show_id,seat_code,booking_id) VALUES($1,$2,$3) ON CONFLICT DO NOTHING',[b.show,seat,b._id]);
            }
        }
        for(const f of snapshot.favorites)await c.query('INSERT INTO cinema.favorites(user_id,movie_id,favorite) VALUES($1,$2,true) ON CONFLICT DO NOTHING',[f.userId,f.movieId]);
        const roundtrip=await exportSnapshot(c);
        if(!verifySnapshots(snapshot,roundtrip).passed)throw new Error('Roundtrip differs; import rolled back');
        return {counts:Object.fromEntries(['users','movies','shows','bookings','favorites'].map(key=>[key,snapshot[key].length])),verified:true};
    });
}

export async function exportSnapshot(client) {
    const movies=(await client.query('SELECT id,data FROM cinema.movies ORDER BY id')).rows.map(r=>({...r.data,_id:r.id}));
    const users=(await client.query('SELECT profile FROM cinema.users WHERE NOT deleted ORDER BY id')).rows.map(r=>r.profile);
    const shows=[];
    for(const r of (await client.query('SELECT * FROM cinema.shows ORDER BY id')).rows){
        const seats=(await client.query('SELECT r.seat_code,b.user_id FROM cinema.seat_reservations r JOIN cinema.bookings b ON b.id=r.booking_id WHERE r.show_id=$1',[r.id])).rows;
        shows.push({...r.legacy,_id:r.id,movie:r.movie_id,showDateTime:new Date(r.starts_at).toISOString(),showPrice:Number(r.price_minor)/100,occupiedSeats:Object.fromEntries(seats.map(s=>[s.seat_code,s.user_id]))});
    }
    const bookings=[];
    for(const r of (await client.query('SELECT * FROM cinema.bookings ORDER BY id')).rows){
        const seats=(await client.query('SELECT seat_code FROM cinema.booking_seats WHERE booking_id=$1',[r.id])).rows.map(s=>s.seat_code);
        // Preserve original seat order while proving membership against normalized rows.
        const original=r.legacy.bookedSeats||seats;
        const bookedSeats=original.length===seats.length&&original.every(s=>seats.includes(s))?original:seats;
        bookings.push({...r.legacy,_id:r.id,user:r.user_id,show:r.show_id,amount:Number(r.amount_minor)/100,bookedSeats,isPaid:r.status==='paid',paymentLink:r.checkout_url||'',createdAt:new Date(r.created_at).toISOString(),updatedAt:new Date(r.updated_at).toISOString()});
    }
    const favorites=(await client.query('SELECT user_id AS "userId",movie_id AS "movieId" FROM cinema.favorites WHERE favorite ORDER BY user_id,movie_id')).rows;
    return {movies,users,shows,bookings,favorites};
}

export async function snapshotCommand(pool,command,input,output) {
    if(command==='export'){await writeFile(output??input,JSON.stringify(await exportSnapshot(pool),null,2),{flag:'wx',mode:0o600});return;}
    const snapshot=validateSnapshot(JSON.parse(await readFile(input,'utf8')));
    if(command==='dry-run')return {valid:true,counts:Object.fromEntries(['users','movies','shows','bookings','favorites'].map(k=>[k,snapshot[k].length]))};
    if(command!=='import')throw new Error('Expected dry-run, import or export');
    return importSnapshot(pool,snapshot);
}
