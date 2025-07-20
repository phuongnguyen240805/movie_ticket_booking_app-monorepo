import userRoutes from "./client/userRoutes.js";

const routes = (app) => {
    // [GET]: /api/movie-bookings
    app.use('/api/movie-bookings', userRoutes);
}

export default routes;