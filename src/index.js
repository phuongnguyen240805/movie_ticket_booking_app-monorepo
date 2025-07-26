import express from 'express';
import cors from 'cors';
import morgan from 'morgan';
import 'dotenv/config';
import { clerkMiddleware } from '@clerk/express'
import { serve } from "inngest/express";

import connectDB from './configs/db.js';
import routes from './routes/index.js';
import { inngest, functions } from "./inngest/index.js";
import { stripeWebhook } from './stripe/stripeWebhooks.js';

const app = express();
const port = process.env.PORT || 3000;

// connect db
await connectDB();

// Stripe webhook must come BEFORE express.json()
app.use('/api/stripe', express.raw({ type: 'application/json' }), stripeWebhook);

// Middleware
app.use(express.json());
app.use(cors());
app.use(morgan('dev')); // Log HTTP requests in development format
app.use(clerkMiddleware());

// API routes
routes(app);
app.use('/api/inngest', serve({ client: inngest, functions })); //ingest routes

// Localhost
app.listen(port, () => {
    console.log(`App listening on port http://localhost:${port}`);
});