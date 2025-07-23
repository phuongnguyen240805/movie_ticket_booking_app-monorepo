import express from "express";
import AdminController from "../controllers/adminController.js";
import { protectAdmin } from "../middlewares/auth.js";

const adminRouter = express.Router();

adminRouter.get('/is-admin', protectAdmin, AdminController.isAdmin);

adminRouter.get('/dashboard', protectAdmin, AdminController.getDashboardData);

adminRouter.get('/all-shows', protectAdmin, AdminController.getAllShows);

adminRouter.get('/all-bookings', protectAdmin, AdminController.getAllBookings);

export default adminRouter;