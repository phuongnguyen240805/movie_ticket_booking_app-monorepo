import express from 'express';
import cors from 'cors';
import morgan from 'morgan';
import 'dotenv/config';

const app = express();
const port = 3000;

// Middleware
app.use(express.json());
app.use(cors());
app.use(morgan('dev')); // Log HTTP requests in development format

// API routes
app.get('/', (req, res) => {
    res.send('Hello World!')
});

app.listen(port, () => {
    console.log(`App listening on port http://localhost:${port}`)
});