import express from "express";
import UserController from "../controllers/userController.js";

const userRouter = express.Router();

userRouter.get('/bookings', UserController.getUserBookings);

// userRouter.get('/now-playing', UserController.getNowPlayingMovies);

userRouter.post('/favorites/:movieId', UserController.updateFavorite);

export default userRouter;