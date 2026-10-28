import express from "express";
import UserController from "../controllers/userController.js";

const userRouter = express.Router();

userRouter.get('/bookings', UserController.getUserBookings);

userRouter.post('/update-favorite', UserController.updateFavorite);

userRouter.get('/favorites', UserController.getFavorites);

export default userRouter;
