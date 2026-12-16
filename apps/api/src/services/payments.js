import { AppError } from '../repositories/postgres.js';

export function createStripeWebhook(stripe,payments,secret) {
    return async(req,res)=>{
        let event;
        try {event=stripe.webhooks.constructEvent(req.body,req.headers['stripe-signature'],secret);}
        catch {return res.status(400).json({success:false,message:'Invalid webhook signature'});}
        try {await payments.handleEvent(event);return res.json({received:true});}
        catch {return res.status(500).json({success:false,message:'Payment processing failed; retry delivery'});}
    };
}

export function createPayments(repository, stripe, webUrl) {
    const url=new URL(webUrl);
    if(!['https:','http:'].includes(url.protocol)||url.username||url.password||
       (url.protocol==='http:'&&!['localhost','127.0.0.1'].includes(url.hostname))) throw new Error('WEB_APP_URL must be a trusted HTTPS origin');
    const webReturnUrl=new URL('/my-bookings',url).toString();
    function mobileReturnUrl(value, status) {
        if (value === undefined) return null;
        let target;
        try { target = new URL(value); } catch { throw new AppError(400,'INVALID_RETURN_URL','Invalid mobile return URL'); }
        const expoGo = target.protocol === 'exp:' && target.pathname.endsWith('/--/payment-return');
        const nativeApp = target.protocol === 'moviebooking:' && (target.hostname === 'payment-return' || target.pathname === '/payment-return');
        if ((!expoGo && !nativeApp) || target.username || target.password || target.hash || target.search) {
            throw new AppError(400,'INVALID_RETURN_URL','Mobile return URL must point to this app payment-return screen');
        }
        return `${target.protocol}//${target.host}${target.pathname}?checkout=${status}`;
    }
    async function checkout(id, { returnUrl } = {}) {
        const row=await repository.checkoutRecord(id);
        if(!row||row.status!=='pending') throw new AppError(409,'BOOKING_CLOSED','Booking is no longer pending');
        if(row.stripe_session_id)return stripe.checkout.sessions.retrieve(row.stripe_session_id);
        // Stable parameters + key recover an ambiguous network timeout without creating a second charge.
        const mobileSuccessUrl=mobileReturnUrl(returnUrl,'success');
        const mobileCancelUrl=mobileReturnUrl(returnUrl,'cancelled');
        const session=await stripe.checkout.sessions.create({
            success_url:mobileSuccessUrl ? `${mobileSuccessUrl}&session_id={CHECKOUT_SESSION_ID}` : `${webReturnUrl}?checkout=success&session_id={CHECKOUT_SESSION_ID}`,
            cancel_url:mobileCancelUrl || `${webReturnUrl}?checkout=cancelled`,mode:'payment',
            line_items:[{price_data:{currency:row.currency,unit_amount:Number(row.amount_minor),product_data:{name:'Movie booking'}},quantity:1}],
            metadata:{bookingId:id},expires_at:Math.floor(new Date(row.hold_expires_at).getTime()/1000),
        },{idempotencyKey:`checkout:${id}`});
        await repository.attachCheckout(id,session);
        return session;
    }
    return {
        checkout,
        async reconcilePendingBookings(userId) {
            const pending=await repository.pendingCheckoutSessions(userId);
            for(const booking of pending) {
                try {
                    const session=await stripe.checkout.sessions.retrieve(booking.stripe_session_id);
                    if(session.payment_status==='paid') {
                        await repository.settlePayment(`booking-refresh:${session.id}`,session);
                    }
                } catch(error) {
                    // A temporary Stripe failure must not prevent the user from seeing
                    // their bookings; the next refresh or webhook can reconcile it.
                    console.error('Stripe booking reconciliation failed',error.code||error.name);
                }
            }
        },
        async expire(id) {
            const row=await repository.checkoutRecord(id);
            if(!row||row.status!=='pending'||new Date(row.hold_expires_at)>new Date())return;
            let session;
            if(row.stripe_session_id)session=await stripe.checkout.sessions.retrieve(row.stripe_session_id);
            else {
                // Never create a new session after the hold deadline. Recover a creation whose
                // HTTP response was lost by listing the original creation window instead.
                for await(const candidate of stripe.checkout.sessions.list({
                    created:{gte:Math.floor(new Date(row.created_at).getTime()/1000)-60,lte:Math.ceil(new Date(row.hold_expires_at).getTime()/1000)},limit:100,
                })) {
                    if(candidate.metadata?.bookingId===id){
                        if(session&&session.id!==candidate.id)throw new Error('Multiple checkout sessions require manual reconciliation');
                        session=candidate;
                    }
                }
                if(!session){await repository.expire(id);return;}
                await repository.attachCheckout(id,session);
            }
            if(session.status==='open') {
                try {session=await stripe.checkout.sessions.expire(session.id);}
                catch {session=await stripe.checkout.sessions.retrieve(session.id);}
            }
            if(session.payment_status==='paid')return repository.settlePayment(`reconcile:${session.id}`,session);
            if(session.status==='expired')await repository.expire(id);
            else throw new Error('Checkout still active; retry payment reconciliation');
        },
        async handleEvent(event) {
            if(['checkout.session.completed','checkout.session.async_payment_succeeded'].includes(event.type)) {
                if(event.data.object.payment_status==='paid') await repository.settlePayment(event.id,event.data.object);
            } else if(event.type==='payment_intent.succeeded') {
                const sessions=await stripe.checkout.sessions.list({payment_intent:event.data.object.id});
                const session=sessions.data.find(s=>s.metadata?.bookingId);
                if(!session)throw new Error('Checkout session not available; retry webhook');
                await repository.settlePayment(event.id,session);
            }
        },
    };
}
