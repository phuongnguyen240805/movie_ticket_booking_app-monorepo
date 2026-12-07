import 'dotenv/config';
import mongoose from 'mongoose';
import { clerkClient } from '@clerk/express';
import Stripe from 'stripe';
import { writeFile } from 'node:fs/promises';
import path from 'node:path';

// Read-only export. Existing destination is never overwritten.
const outputArgument=process.argv[2];
if(!outputArgument)throw new Error('Usage: export-mongo.mjs <private-snapshot.json>');
const output=path.resolve(process.env.INIT_CWD||process.cwd(),outputArgument);
try {
    await mongoose.connect(`${process.env.MONGODB_URI}/Movie_Ticket_Bookings_App-Atlas`);
    const db=mongoose.connection.db;
    const snapshot={};
    for(const name of ['movies','shows','bookings','users'])snapshot[name]=await db.collection(name).find({}).toArray();
    snapshot.favorites=[];
    // Clerk can have profiles not yet synchronized into the old Mongo users collection.
    for(let offset=0;;offset+=100){
        const {data}=await clerkClient.users.getUserList({limit:100,offset});
        for(const user of data){
            if(!snapshot.users.some(u=>u._id===user.id))snapshot.users.push({_id:user.id,name:[user.firstName,user.lastName].filter(Boolean).join(' '),email:user.emailAddresses.find(e=>e.id===user.primaryEmailAddressId)?.emailAddress||'',image:user.imageUrl});
            for(const movieId of user.privateMetadata.favorites||[])snapshot.favorites.push({userId:user.id,movieId:String(movieId)});
        }
        if(data.length<100)break;
    }
    const pending=new Set(snapshot.bookings.filter(b=>!b.isPaid).map(b=>String(b._id)));
    snapshot.checkoutSessions={};
    if(pending.size){
        const stripe=new Stripe(process.env.STRIPE_SECRET_KEY);
        for await(const session of stripe.checkout.sessions.list({limit:100})){
            const id=session.metadata?.bookingId;
            if(pending.has(id)&&!snapshot.checkoutSessions[id])snapshot.checkoutSessions[id]={id:session.id,expires_at:session.expires_at,payment_intent:session.payment_intent};
            if(Object.keys(snapshot.checkoutSessions).length===pending.size)break;
        }
    }
    await writeFile(output,JSON.stringify(snapshot,null,2),{flag:'wx',mode:0o600});
    console.log('Private snapshot exported; validate with data-migration dry-run before importing.');
} catch {console.error('Source export failed. Check source access and destination; credentials and user records are omitted.');process.exitCode=1;}
finally {await mongoose.disconnect();}
