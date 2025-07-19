import userRoutes from "./client/userRoutes.js";

const routes = (app) => {
    // [GET]: /
    app.use('/', userRoutes);
}

export default routes;