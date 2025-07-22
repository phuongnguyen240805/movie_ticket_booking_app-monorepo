import express from "express";
import bookingController from "../controllers/bookingController.js";

const bookingRouter = express.Router();

bookingRouter.post('/create', bookingController.createBooking);

bookingRouter.get('/seats/:showId', bookingController.getOccupiedSeat);

export default bookingRouter;