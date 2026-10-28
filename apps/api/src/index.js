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
    const [{ default: connectDB }, { default: routes }, { clerkMiddleware }, { serve },
        { inngest, functions }, { stripeWebhook }, { getMongoCatalog }] = await Promise.all([
        import('./configs/db.js'), import('./routes/index.js'), import('@clerk/express'),
        import('inngest/express'), import('./services/inngest/index.js'),
        import('./services/stripe/stripeWebhooks.js'), import('./data/catalog.js'),
    ]);
    await connectDB();
    options = {
        source: 'mongo', getCatalog: getMongoCatalog,
        beforeJson: app => app.use('/api/stripe', express.raw({ type: 'application/json' }), stripeWebhook),
        legacyRoutes: app => {
            app.use(clerkMiddleware());
            routes(app);
            app.use('/api/inngest', serve({ client: inngest, functions }));
        },
    };
}
const allowedOrigins = (process.env.CORS_ORIGIN || 'http://localhost:5173').split(',').map(value => value.trim());
const app = createApp({ ...options, allowedOrigins });
const port = Number(process.env.PORT || 3000);
const server = app.listen(port, () => {
    const address = server.address();
    console.log(`API listening on port ${typeof address === 'object' ? address.port : port}; data source: ${options.source}`);
});
