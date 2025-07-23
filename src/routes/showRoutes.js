import express from "express";
import ShowController from "../controllers/showController.js";
import { protectAdmin } from "../middlewares/auth.js";

const showRouter = express.Router();

showRouter.get('/now-playing', protectAdmin, ShowController.getNowPlayingMovies);

showRouter.post('/add', protectAdmin, ShowController.addShow);

showRouter.get('/all', ShowController.getShows);

showRouter.get('/:movieId', ShowController.getShow);

export default showRouter;