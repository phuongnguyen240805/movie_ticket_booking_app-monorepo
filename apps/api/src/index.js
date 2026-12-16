import 'dotenv/config';
import express from 'express';
import { createApp } from './app.js';

const demo = process.env.DATA_SOURCE === 'demo';
if (demo && process.env.NODE_ENV === 'production') throw new Error('Demo mode is disabled in production');
let options;
if (demo) {
    const { demoMovies, demoRoutes } = await import('./data/demo.js');
    options = { source: 'demo', getCatalog: async () => structuredClone(demoMovies), legacyRoutes: demoRoutes };
} else {
    const [{ createPool }, { createRepository }, { createRoutes }, { clerkMiddleware,clerkClient }, { serve },
        { inngest }, { createFunctions }, { createPayments,createStripeWebhook }, { default: Stripe }, { default: tmdb }, { default: sendEmail }] = await Promise.all([
        import('./configs/postgres.js'),import('./repositories/postgres.js'),import('./routes/postgresRoutes.js'),import('@clerk/express'),
        import('inngest/express'),import('./services/inngest/inngestClient.js'),import('./services/inngest/postgresFunctions.js'),
        import('./services/payments.js'),import('stripe'),import('./utils/tmdbRequest.js'),import('./configs/nodeMailer.js'),
    ]);
    const pool=createPool();
    await pool.query('SELECT id FROM cinema.movies LIMIT 0'); // Fail fast; never silently fall back to Mongo.
    const repository=createRepository(pool);
    const stripe=new Stripe(process.env.STRIPE_SECRET_KEY,{timeout:10_000,maxNetworkRetries:1});
    if(process.env.NODE_ENV==='production'&&!process.env.WEB_APP_URL)throw new Error('WEB_APP_URL is required in production');
    const payments=createPayments(repository,stripe,process.env.WEB_APP_URL||'http://localhost:5173');
    const functions=createFunctions(inngest,repository,payments,sendEmail);
    const authorize=async(req,admin)=>{
        const userId=req.auth()?.userId;
        if(!userId)return null;
        if(admin||!await repository.hasUser(userId)){
            const profile=await clerkClient.users.getUser(userId);
            if(admin&&profile.privateMetadata.role!=='admin') {const error=new Error('Admin access required');error.status=403;error.code='FORBIDDEN';throw error;}
            await repository.syncUser({id:profile.id,first_name:profile.firstName,last_name:profile.lastName,image_url:profile.imageUrl,
                primary_email_address_id:profile.primaryEmailAddressId,email_addresses:profile.emailAddresses.map(e=>({id:e.id,email_address:e.emailAddress}))},profile.updatedAt);
        }
        return {userId};
    };
    options = {
        source: 'postgres', getCatalog: ()=>repository.getCatalog(),
        databaseDiagnostics: () => ({ max: pool.options.max, total: pool.totalCount, idle: pool.idleCount, waiting: pool.waitingCount }),
        beforeJson: app => app.post('/api/stripe',express.raw({type:'application/json'}),createStripeWebhook(stripe,payments,process.env.STRIPE_WEBHOOK_SECRET)),
        legacyRoutes: app => {
            app.use(clerkMiddleware());
            app.use('/api',createRoutes(repository,{payments,tmdb,authorize}));
            app.use('/api/inngest', serve({ client: inngest, functions }));
        },
    };
    process.once('SIGTERM',()=>{server.close(()=>pool.end());});
    process.once('SIGINT',()=>{server.close(()=>pool.end());});
}
const allowedOrigins = (process.env.CORS_ORIGIN || 'http://localhost:5173').split(',').map(value => value.trim());
const app = createApp({ ...options, allowedOrigins });
const port = Number(process.env.PORT || 3000);
const server = app.listen(port, error => {
    if (error) {
        console.error(`API failed to listen on port ${port}: ${error.code || error.message}`);
        process.exitCode = 1;
        return;
    }
    const address = server.address();
    const poolMax=options.databaseDiagnostics?.().max;
    console.log(`API listening on port ${address && typeof address === 'object' ? address.port : port}; data source: ${options.source}${poolMax ? `; DB pool max: ${poolMax}` : ''}`);
});
