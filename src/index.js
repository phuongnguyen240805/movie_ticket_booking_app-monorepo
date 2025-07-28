import express from 'express';
import cors from 'cors';
import morgan from 'morgan';
import 'dotenv/config';
import { clerkMiddleware } from '@clerk/express'
import { serve } from "inngest/express";

import connectDB from './configs/db.js';
import routes from './routes/index.js';
import { inngest, functions } from "./services/inngest/index.js";
import { stripeWebhook } from './services/stripe/stripeWebhooks.js';

const app = express();
const port = process.env.PORT || 3000;

// connect db
await connectDB();

// CORS: Cho phép các origin gọi API
const allowedOrigins = process.env.CORS_ORIGIN?.split(',') || [];

// Stripe webhook route before json middleware
app.use('/api/stripe', express.raw({ type: 'application/json' }), stripeWebhook); 

// Middleware
app.use(express.json());
app.use(cors({
  origin: allowedOrigins,
}));
app.use(morgan('dev')); // Log HTTP requests in development format
app.use(clerkMiddleware());

// API routes
routes(app);
app.use('/api/inngest', serve({ client: inngest, functions })); //ingest routes

// Localhost
app.listen(port, () => {
    console.log(`App listening on port http://localhost:${port}`);
});