import bookingRouter from "./bookingRoutes.js";
import showRouter from "./showRoutes.js";
import adminRouter from "./adminRoutes.js";

const routes = (app) => {
    // check server
    app.get('/api/health', (req, res) => {
        res.status(200).json({ success: true, message: 'Server is healthy' });
    });

    // [GET]: /api/show
    app.use('/api/show', showRouter);

    // [GET]: /api/booking
    app.use('/api/booking', bookingRouter);

    // [GET]: /api/admin
    app.use('/api/admin', adminRouter);
}

export default routes;