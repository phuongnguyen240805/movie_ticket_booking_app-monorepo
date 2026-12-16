import { createBookingReceipt } from '../../utils/bookingReceipt.js';

export function createFunctions(inngest,repository,payments,sendEmail) {
    const escape=value=>String(value??'').replace(/[&<>"']/g,ch=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]));
    const userSync=(id,event,deleted=false)=>inngest.createFunction({id},{event},async({event})=>{
        const version=Number(event.data.updated_at||event.ts);
        if(!Number.isSafeInteger(version)||version<=0)throw new Error('Missing Clerk event version');
        await repository.syncUser(event.data,version,deleted);
    });
    return [
        userSync('sync-user-from-clerk','clerk/user.created'),
        userSync('update-user-from-clerk','clerk/user.updated'),
        userSync('delete-user-with-clerk','clerk/user.deleted',true),
        inngest.createFunction({id:'release-seats-delete-booking'},{event:'app/checkpayment'},async({event,step})=>{
            const booking=await step.run('load-deadline',()=>repository.loadBooking(event.data.bookingId));
            if(!booking)return;
            await step.sleepUntil('wait-for-checkout-expiry',new Date(booking.holdExpiresAt));
            await step.run('reconcile-and-release',()=>payments.expire(booking._id));
        }),
        inngest.createFunction({id:'send-booking-confirmation-email'},{event:'app/show.booked'},async({event,step})=>{
            const booking=await step.run('load-paid-booking',()=>repository.loadBooking(event.data.bookingId));
            if(!booking?.isPaid)return;
            const recipient=await step.run('load-recipient',async()=>(await repository.users()).find(u=>u._id===booking.user));
            if(!recipient?.email)throw new Error(`Cannot send booking confirmation for ${booking._id}: customer email is missing`);
            const receipt=createBookingReceipt(booking,recipient);
            await step.run('send-confirmation',()=>repository.sendOnce(`confirmation:${booking._id}`,()=>sendEmail({
                to:recipient.email,
                subject:`Xác nhận đặt vé: ${booking.show.movie.title}`,
                body:receipt.html,
                attachments:[{filename:`receipt-${booking._id}.pdf`,content:receipt.pdf,contentType:'application/pdf'}],
            })));
        }),
        inngest.createFunction({id:'send-show-reminders'},{cron:'0 * * * *'},async({step})=>{
            const tasks=await step.run('prepare-reminder-tasks',()=>repository.reminderTasks());
            for(const task of tasks){if(!task.user?.email)continue;await step.run(`remind:${task.booking._id}`,()=>repository.sendOnce(`reminder:${task.booking._id}`,()=>sendEmail({to:task.user.email,subject:`Nhắc lịch: ${task.booking.show.movie.title}`,body:`<p>Suất chiếu của bạn bắt đầu lúc ${escape(task.booking.show.showDateTime)}.</p>`})));}
        }),
        inngest.createFunction({id:'send-new-show-notifications'},{event:'app/show.added'},async({event,step})=>{
            const users=await step.run('load-recipients',()=>repository.users());
            for(const user of users){if(!user.email)continue;await step.run(`notify:${user._id}`,()=>repository.sendOnce(`show:${event.id}:${user._id}`,()=>sendEmail({to:user.email,subject:`Suất chiếu mới: ${event.data.movieTitle}`,body:`<p>${escape(event.data.movieTitle)} đã có suất chiếu mới.</p>`})));}
        }),
        inngest.createFunction({id:'dispatch-database-outbox'},{cron:'* * * * *'},async()=>repository.dispatch(event=>inngest.send(event))),
        inngest.createFunction({id:'reconcile-expired-payments'},{cron:'*/5 * * * *'},async({step})=>{
            const rows=await step.run('load-overdue',async()=>(await repository.pool.query("SELECT id FROM cinema.bookings WHERE status='pending' AND hold_expires_at<=now() LIMIT 100")).rows);
            for(const row of rows)await step.run(`reconcile:${row.id}`,()=>payments.expire(row.id));
        }),
        inngest.createFunction({id:'alert-payment-review'},{event:'app/payment.review'},async({event,step})=>{
            // Deliberately fail visibly until an operator resolves late/conflicting payments.
            await step.run('record-review',async()=>{console.error(`Payment requires review for booking ${event.data.bookingId}`);});
            return {status:'payment_review',bookingId:event.data.bookingId};
        }),
    ];
}
