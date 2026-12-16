import express from 'express';
import cors from 'cors';

// Inject infrastructure so tests never connect to Mongo, Clerk or Stripe.
export function createApp({ getCatalog, source = 'postgres', beforeJson = () => {},
    legacyRoutes = () => {}, allowedOrigins = [], databaseDiagnostics } = {}) {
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
    app.use((error, req, res, _next) => {
        const poolTimeout=error.message==='timeout exceeded when trying to connect';
        const status=poolTimeout?503:Number.isInteger(error.status)&&error.status>=400&&error.status<500?error.status:500;
        if(status===500||poolTimeout)console.error('API request failed',{
            method:req.method,
            path:req.path,
            code:error.code||null,
            name:error.name||'Error',
            message:error.message||'Unknown error',
            database:databaseDiagnostics?.()||null,
            stack:error.stack,
        });
        res.status(status).json({success:false,
            code:poolTimeout?'DATABASE_BUSY':status===500?'INTERNAL_ERROR':error.code||'BAD_REQUEST',
            message:poolTimeout?'Database is busy; try again shortly.':status===500?'Unable to complete request':error.message});
    });
    return app;
}
