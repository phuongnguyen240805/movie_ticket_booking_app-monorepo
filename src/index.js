import express from 'express';
import cors from 'cors';
import morgan from 'morgan';
import 'dotenv/config';
import connectDB from './configs/db.js';
import { clerkMiddleware } from '@clerk/express'
import routes from './routes/index.js';
import { serve } from "inngest/express";
import { inngest, functions } from "./inngest/index.js";

const app = express();
const port = 3000;

await connectDB();

// Middleware
app.use(express.json());
app.use(cors());
app.use(morgan('dev')); // Log HTTP requests in development format
app.use(clerkMiddleware())

// API routes
routes(app);
app.use('api/inngest', serve({ client: inngest, functions }));


app.listen(port, () => {
    console.log(`App listening on port http://localhost:${port}`)
});