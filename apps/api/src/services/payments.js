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
    const returnUrl=new URL('/my-bookings',url).toString();
    async function checkout(id) {
        const row=await repository.checkoutRecord(id);
        if(!row||row.status!=='pending') throw new AppError(409,'BOOKING_CLOSED','Booking is no longer pending');
        if(row.stripe_session_id)return stripe.checkout.sessions.retrieve(row.stripe_session_id);
        // Stable parameters + key recover an ambiguous network timeout without creating a second charge.
        const session=await stripe.checkout.sessions.create({
            success_url:returnUrl,cancel_url:returnUrl,mode:'payment',
            line_items:[{price_data:{currency:row.currency,unit_amount:Number(row.amount_minor),product_data:{name:'Movie booking'}},quantity:1}],
            metadata:{bookingId:id},expires_at:Math.floor(new Date(row.hold_expires_at).getTime()/1000),
        },{idempotencyKey:`checkout:${id}`});
        await repository.attachCheckout(id,session);
        return session;
    }
    return {
        checkout,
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
