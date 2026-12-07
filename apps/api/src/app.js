import express from 'express';
import cors from 'cors';

// Inject infrastructure so tests never connect to Mongo, Clerk or Stripe.
export function createApp({ getCatalog, source = 'postgres', beforeJson = () => {},
    legacyRoutes = () => {}, allowedOrigins = [] } = {}) {
    const app = express();
    app.disable('x-powered-by');
    app.use(cors({ origin: allowedOrigins }));
    beforeJson(app);
    app.use(express.json({ limit: '1mb' }));
    app.get('/api/health', (_req, res) => res.json({ success: true, message: 'Server is healthy', source }));
    app.get('/api/v2/catalog/snapshot', async (_req, res, next) => {
        try {
            if (!getCatalog) return res.status(503).json({ success: false, message: 'Catalog unavailable' });
            const movies = await getCatalog();
            res.json({ success: true, movies, fetchedAt: new Date().toISOString(), source });
        } catch (error) { next(error); }
    });
    legacyRoutes(app);
    app.use((_req, res) => res.status(404).json({ success: false, message: 'Route not found' }));
    app.use((error, _req, res, _next) => {
        const status=Number.isInteger(error.status)&&error.status>=400&&error.status<500?error.status:500;
        if(status===500)console.error('API request failed',error.code||error.name);
        res.status(status).json({success:false,code:status===500?'INTERNAL_ERROR':error.code||'BAD_REQUEST',message:status===500?'Unable to complete request':error.message});
    });
    return app;
}
