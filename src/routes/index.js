import userRoutes from "./client/userRoutes.js";

const routes = (app) => {
    // Health check endpoint for Render
    app.get('/api/health', (req, res) => {
        res.status(200).json({ status: 'OK', message: 'Server is running' });
    });

    // [GET]: /api/movie-bookings
    app.use('/api/movie-bookings', userRoutes);
}

export default routes;