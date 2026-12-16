import { randomUUID, createHash } from 'node:crypto';
import { transaction } from '../configs/postgres.js';

export class AppError extends Error {
    constructor(status, code, message) { super(message); this.status=status; this.code=code; }
}
export function minorUnits(value) {
    const text=String(value);
    if (!/^\d+(\.\d{1,2})?$/.test(text)) throw new AppError(400,'INVALID_AMOUNT','Amount must have at most two decimal places');
    const [whole, fraction='']=text.split('.');
    const result=Number(whole)*100+Number(fraction.padEnd(2,'0'));
    if (!Number.isSafeInteger(result)) throw new AppError(400,'INVALID_AMOUNT','Amount exceeds supported range');
    return result;
}
const number = value => { const n=Number(value); if(!Number.isSafeInteger(n)) throw new Error('Unsafe database integer'); return n; };
const movie = row => row ? { ...row.data, _id:row.id } : null;
const user = row => row ? { ...row.profile, _id:row.id } : null;
const show = row => row ? { ...row.legacy, _id:row.id, movie:row.movie_id, showDateTime:new Date(row.starts_at), showPrice:number(row.price_minor)/100, occupiedSeats:{} } : null;

export function createRepository(pool) {
    const query=(sql,params=[])=>pool.query(sql,params);
    async function enqueue(client,id,name,data) {
        await client.query('INSERT INTO cinema.outbox_events(id,name,data) VALUES($1,$2,$3) ON CONFLICT DO NOTHING',[id,name,data]);
    }
    async function loadShow(id, client=pool) {
        const row=(await client.query('SELECT * FROM cinema.shows WHERE id=$1',[id])).rows[0];
        if(!row) return null;
        const result=show(row);
        result.movie=movie((await client.query('SELECT * FROM cinema.movies WHERE id=$1',[row.movie_id])).rows[0]);
        const seats=(await client.query('SELECT r.seat_code,b.user_id FROM cinema.seat_reservations r JOIN cinema.bookings b ON b.id=r.booking_id WHERE r.show_id=$1',[id])).rows;
        result.occupiedSeats=Object.fromEntries(seats.map(s=>[s.seat_code,s.user_id]));
        return result;
    }
    async function loadBooking(id,client=pool) {
        const row=(await client.query('SELECT * FROM cinema.bookings WHERE id=$1',[id])).rows[0];
        if(!row) return null;
        return { ...row.legacy, _id:row.id, user:row.user_id, show:await loadShow(row.show_id,client),
            amount:number(row.amount_minor)/100, bookedSeats:(await client.query('SELECT seat_code FROM cinema.booking_seats WHERE booking_id=$1 ORDER BY seat_code',[id])).rows.map(s=>s.seat_code),
            isPaid:row.status==='paid', paymentLink:row.status==='pending' ? row.checkout_url || '' : '',
            status:row.status, currency:row.currency, paymentReference:row.stripe_payment_id || row.stripe_session_id || '',
            holdExpiresAt:new Date(row.hold_expires_at).toISOString(),
            createdAt:new Date(row.created_at),updatedAt:new Date(row.updated_at) };
    }
    return {
        pool, enqueue, loadShow, loadBooking,
        async getMovie(id) { return movie((await query('SELECT * FROM cinema.movies WHERE id=$1',[id])).rows[0]); },
        async getCatalog() {
            return (await query('SELECT m.* FROM cinema.movies m JOIN (SELECT movie_id,min(starts_at) AS first_show FROM cinema.shows WHERE starts_at >= now() GROUP BY movie_id) s ON s.movie_id=m.id ORDER BY s.first_show,m.id')).rows.map(movie);
        },
        async movieShows(id) { return (await query('SELECT * FROM cinema.shows WHERE movie_id=$1 AND starts_at>=now() ORDER BY starts_at',[id])).rows.map(show); },
        async allShows() {
            // Fetch upcoming show, movie and occupied seats in one query. The old
            // Promise.all(loadShow(...)) opened several pool connections per show,
            // which could starve favorite and booking requests when Admin loaded.
            const rows=(await query(`SELECT s.id AS show_id,s.movie_id,s.starts_at,s.price_minor,s.legacy AS show_legacy,
                m.data AS movie_data,COALESCE(jsonb_object_agg(r.seat_code,b.user_id)
                  FILTER (WHERE r.seat_code IS NOT NULL),'{}'::jsonb) AS occupied_seats
              FROM cinema.shows s
              JOIN cinema.movies m ON m.id=s.movie_id
              LEFT JOIN cinema.seat_reservations r ON r.show_id=s.id
              LEFT JOIN cinema.bookings b ON b.id=r.booking_id
              WHERE s.starts_at>=now()
              GROUP BY s.id,m.id
              ORDER BY s.starts_at`)).rows;
            return rows.map(row=>({
                ...row.show_legacy,_id:row.show_id,movie:movie({id:row.movie_id,data:row.movie_data}),
                showDateTime:new Date(row.starts_at),showPrice:number(row.price_minor)/100,
                occupiedSeats:row.occupied_seats||{},
            }));
        },
        async listBookings(userId) {
            // A booking card needs its show, movie, seats and (for admin) user. Fetch
            // them in one aggregate query instead of issuing 3+ sequential queries
            // for every booking; users with a long history otherwise block the page.
            const rows=(await query(`SELECT b.*,s.id AS show_id,s.movie_id,s.starts_at,s.price_minor,s.legacy AS show_legacy,
                    m.data AS movie_data,
                    COALESCE(jsonb_agg(bs.seat_code ORDER BY bs.seat_code)
                      FILTER (WHERE bs.seat_code IS NOT NULL),'[]'::jsonb) AS booked_seats,
                    u.profile AS user_profile
                FROM cinema.bookings b
                JOIN cinema.shows s ON s.id=b.show_id
                JOIN cinema.movies m ON m.id=s.movie_id
                LEFT JOIN cinema.booking_seats bs ON bs.booking_id=b.id
                LEFT JOIN cinema.users u ON u.id=b.user_id
                ${userId ? "WHERE b.user_id=$1 AND b.status IN ('pending','paid','payment_review')" : ''}
                GROUP BY b.id,s.id,m.id,u.id
                ORDER BY b.created_at DESC`,userId?[userId]:[])).rows;
            return rows.map(row=>({
                ...row.legacy,_id:row.id,user:userId?row.user_id:user({id:row.user_id,profile:row.user_profile}),
                show:{...row.show_legacy,_id:row.show_id,movie:movie({id:row.movie_id,data:row.movie_data}),
                    showDateTime:new Date(row.starts_at),showPrice:number(row.price_minor)/100,occupiedSeats:{}},
                amount:number(row.amount_minor)/100,bookedSeats:row.booked_seats,
                isPaid:row.status==='paid',paymentLink:row.status==='pending'?row.checkout_url||'':'',
                status:row.status,currency:row.currency,paymentReference:row.stripe_payment_id||row.stripe_session_id||'',
                holdExpiresAt:new Date(row.hold_expires_at).toISOString(),
                createdAt:new Date(row.created_at),updatedAt:new Date(row.updated_at),
            }));
        },
        async paidReceipt(bookingId,userId) {
            const row=(await query("SELECT id FROM cinema.bookings WHERE id=$1 AND user_id=$2 AND status='paid'",[bookingId,userId])).rows[0];
            if(!row)return null;
            const booking=await loadBooking(row.id);
            const recipient=user((await query('SELECT * FROM cinema.users WHERE id=$1 AND NOT deleted',[userId])).rows[0]);
            return {booking,recipient};
        },
        async dashboard() {
            const totals=(await query("SELECT count(*) AS count,coalesce(sum(amount_minor),0) AS revenue FROM cinema.bookings WHERE status='paid'")).rows[0];
            return {totalBookings:number(totals.count),totalRevenue:number(totals.revenue)/100,activeShows:await this.allShows(),totalUser:number((await query('SELECT count(*) AS count FROM cinema.users WHERE NOT deleted')).rows[0].count)};
        },
        async addShows(data,shows,price) {
            return transaction(pool,async c=>{
                await c.query('INSERT INTO cinema.movies(id,data) VALUES($1,$2) ON CONFLICT DO NOTHING',[String(data._id),data]);
                let added=0;
                for(const startsAt of shows) added+=(await c.query('INSERT INTO cinema.shows(id,movie_id,starts_at,price_minor) VALUES($1,$2,$3,$4) ON CONFLICT(movie_id,starts_at) DO NOTHING',[randomUUID(),String(data._id),startsAt,minorUnits(price)])).rowCount;
                if(added) await enqueue(c,randomUUID(),'app/show.added',{movieTitle:data.title});
                return added;
            });
        },
        async syncUser(data,version,deleted=false) {
            const profile={_id:data.id,name:[data.first_name,data.last_name].filter(Boolean).join(' '),email:(data.email_addresses?.find(e=>e.id===data.primary_email_address_id)||data.email_addresses?.[0])?.email_address||'',image:data.image_url||''};
            await query(`INSERT INTO cinema.users(id,profile,source_version,deleted) VALUES($1,$2,$3,$4)
              ON CONFLICT(id) DO UPDATE SET profile=CASE WHEN EXCLUDED.deleted THEN cinema.users.profile ELSE EXCLUDED.profile END,source_version=EXCLUDED.source_version,deleted=EXCLUDED.deleted
              WHERE EXCLUDED.source_version>cinema.users.source_version OR (EXCLUDED.source_version=cinema.users.source_version AND EXCLUDED.deleted)`,[data.id,profile,version,deleted]);
        },
        async hasUser(id) { return !!(await query('SELECT id FROM cinema.users WHERE id=$1 AND NOT deleted',[id])).rowCount; },
        async favorites(id) { return (await query('SELECT m.*,f.version FROM cinema.favorites f JOIN cinema.movies m ON m.id=f.movie_id WHERE f.user_id=$1 AND f.favorite ORDER BY m.id',[id])).rows.map(r=>({...movie(r),favoriteVersion:number(r.version)})); },
        async setFavorite(userId,movieId,desired,expectedVersion) {
            return transaction(pool,async c=>{
                await c.query('SELECT id FROM cinema.users WHERE id=$1 FOR UPDATE',[userId]);
                if(!(await c.query('SELECT id FROM cinema.movies WHERE id=$1',[movieId])).rowCount) throw new AppError(404,'MOVIE_NOT_FOUND','Movie not found');
                const previous=(await c.query('SELECT * FROM cinema.favorites WHERE user_id=$1 AND movie_id=$2',[userId,movieId])).rows[0];
                const version=previous?number(previous.version):0;
                if(expectedVersion!==undefined && expectedVersion!==version) throw new AppError(409,'VERSION_CONFLICT','Favorite changed; refresh before retrying');
                const favorite=desired===undefined?!previous?.favorite:desired;
                if(previous?.favorite===favorite) return {favorite,version};
                await c.query('INSERT INTO cinema.favorites(user_id,movie_id,favorite,version) VALUES($1,$2,$3,$4) ON CONFLICT(user_id,movie_id) DO UPDATE SET favorite=EXCLUDED.favorite,version=EXCLUDED.version',[userId,movieId,favorite,version+1]);
                return {favorite,version:version+1};
            });
        },
        async reserve(userId,showId,seats,key) {
            if(!Array.isArray(seats)||!seats.length||seats.length>5||new Set(seats).size!==seats.length||seats.some(s=>typeof s!=='string'||!/^([A-J])([1-9])$/.test(s))) throw new AppError(400,'INVALID_SEATS','Select 1–5 distinct seats from rows A–J, seats 1–9');
            if(typeof key!=='string'||key.length<8||key.length>128) throw new AppError(400,'INVALID_REQUEST_KEY','Idempotency-Key must contain 8–128 characters');
            const sorted=[...seats].sort(); const hash=createHash('sha256').update(JSON.stringify([showId,sorted])).digest('hex');
            return transaction(pool,async c=>{
                await c.query('SELECT id FROM cinema.users WHERE id=$1 FOR UPDATE',[userId]);
                const existing=(await c.query('SELECT id,request_hash FROM cinema.bookings WHERE user_id=$1 AND request_key=$2',[userId,key])).rows[0];
                if(existing) {if(existing.request_hash!==hash)throw new AppError(409,'REQUEST_CONFLICT','Idempotency-Key was used with another booking');return loadBooking(existing.id,c);}
                const s=(await c.query('SELECT * FROM cinema.shows WHERE id=$1 FOR UPDATE',[showId])).rows[0];
                if(!s || new Date(s.starts_at)<=new Date()) throw new AppError(404,'SHOW_NOT_FOUND','Upcoming show not found');
                if((await c.query('SELECT seat_code FROM cinema.seat_reservations WHERE show_id=$1 AND seat_code=ANY($2::text[])',[showId,sorted])).rowCount) throw new AppError(409,'SEAT_TAKEN','Selected seats are not available');
                const id=randomUUID();
                const amount=number(s.price_minor)*seats.length;
                if(!Number.isSafeInteger(amount))throw new AppError(400,'INVALID_AMOUNT','Booking amount exceeds supported range');
                // Stripe Checkout requires at least 30 minutes; use one shared 31-minute deadline.
                await c.query("INSERT INTO cinema.bookings(id,user_id,show_id,amount_minor,status,hold_expires_at,request_key,request_hash) VALUES($1,$2,$3,$4,'pending',now()+interval '31 minutes',$5,$6)",[id,userId,showId,amount,key,hash]);
                for(const seat of sorted) {
                    await c.query('INSERT INTO cinema.booking_seats(booking_id,seat_code) VALUES($1,$2)',[id,seat]);
                    await c.query('INSERT INTO cinema.seat_reservations(show_id,seat_code,booking_id) VALUES($1,$2,$3)',[showId,seat,id]);
                }
                await enqueue(c,`expiry:${id}`,'app/checkpayment',{bookingId:id});
                return loadBooking(id,c);
            });
        },
        async checkoutRecord(id) { return (await query('SELECT * FROM cinema.bookings WHERE id=$1',[id])).rows[0]; },
        async pendingCheckoutSessions(userId) {
            return (await query("SELECT id,stripe_session_id FROM cinema.bookings WHERE user_id=$1 AND status='pending' AND stripe_session_id IS NOT NULL ORDER BY created_at DESC",[userId])).rows;
        },
        async attachCheckout(id,session) {
            await query("UPDATE cinema.bookings SET stripe_session_id=$2,checkout_url=$3,updated_at=now() WHERE id=$1 AND status='pending' AND (stripe_session_id IS NULL OR stripe_session_id=$2)",[id,session.id,session.url]);
        },
        async expire(id) {
            return transaction(pool,async c=>{
                const b=(await c.query('SELECT * FROM cinema.bookings WHERE id=$1 FOR UPDATE',[id])).rows[0];
                if(!b || b.status!=='pending'||new Date(b.hold_expires_at)>new Date())return false;
                await c.query("UPDATE cinema.bookings SET status='expired',checkout_url=NULL,updated_at=now() WHERE id=$1",[id]);
                await c.query('DELETE FROM cinema.seat_reservations WHERE booking_id=$1',[id]);
                return true;
            });
        },
        async settlePayment(eventId,session) {
            const id=session.metadata?.bookingId;
            if(!id) throw new AppError(400,'INVALID_PAYMENT','Missing booking reference');
            return transaction(pool,async c=>{
                const b=(await c.query('SELECT * FROM cinema.bookings WHERE id=$1 FOR UPDATE',[id])).rows[0];
                if(!b)throw new AppError(404,'BOOKING_NOT_FOUND','Booking not found');
                if(session.payment_status!=='paid'||session.amount_total!==number(b.amount_minor)||session.currency!==b.currency||(b.stripe_session_id&&b.stripe_session_id!==session.id))throw new AppError(400,'INVALID_PAYMENT','Payment does not match booking');
                if(!(await c.query("INSERT INTO cinema.processed_events(provider,id) VALUES('stripe',$1) ON CONFLICT DO NOTHING",[eventId])).rowCount)return;
                if(b.status==='paid')return;
                const reserved=(await c.query('SELECT seat_code FROM cinema.seat_reservations WHERE booking_id=$1',[id])).rowCount;
                const expected=(await c.query('SELECT seat_code FROM cinema.booking_seats WHERE booking_id=$1',[id])).rowCount;
                const status=b.status==='pending'&&reserved===expected&&expected>0?'paid':'payment_review';
                await c.query('UPDATE cinema.bookings SET status=$2,stripe_session_id=$3,stripe_payment_id=$4,checkout_url=NULL,updated_at=now() WHERE id=$1',[id,status,session.id,session.payment_intent]);
                if(status==='paid')await enqueue(c,`paid:${id}`,'app/show.booked',{bookingId:id});
                else await enqueue(c,`review:${id}`,'app/payment.review',{bookingId:id});
            });
        },
        async users() {return (await query('SELECT * FROM cinema.users WHERE NOT deleted')).rows.map(user);},
        async reminderTasks() {
            const rows=(await query("SELECT b.id FROM cinema.bookings b JOIN cinema.shows s ON s.id=b.show_id WHERE b.status='paid' AND s.starts_at>now() AND s.starts_at<=now()+interval '8 hours'")).rows;
            return Promise.all(rows.map(async r=>{const booking=await loadBooking(r.id);return {booking,user:user((await query('SELECT * FROM cinema.users WHERE id=$1 AND NOT deleted',[booking.user])).rows[0])};}));
        },
        async dispatch(send) {
            return transaction(pool,async c=>{
                const rows=(await c.query('SELECT * FROM cinema.outbox_events WHERE delivered_at IS NULL ORDER BY created_at LIMIT 20 FOR UPDATE SKIP LOCKED')).rows;
                for(const e of rows) {
                    await send({id:e.id,name:e.name,data:e.data});
                    await c.query('UPDATE cinema.outbox_events SET delivered_at=now() WHERE id=$1',[e.id]);
                }
                return rows.length;
            });
        },
        async sendOnce(key,send) {
            return transaction(pool,async c=>{
                await c.query('SELECT pg_advisory_xact_lock(hashtext($1))',[`email:${key}`]);
                if((await c.query("SELECT id FROM cinema.processed_events WHERE provider='email' AND id=$1",[key])).rowCount)return;
                await send();
                await c.query("INSERT INTO cinema.processed_events(provider,id) VALUES('email',$1)",[key]);
            });
        },
    };
}
