import showRouter from "./showRoutes.js";

const routes = (app) => {
    // check server
    app.get('/api/health', (req, res) => {
        res.status(200).json({ success: true, message: 'Server is healthy' });
    });

    // [GET]: /api/show
    app.use('/api/show', showRouter);
}

export default routes;