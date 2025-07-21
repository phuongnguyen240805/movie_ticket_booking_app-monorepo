import express from "express";
import ShowController from "../controllers/Show/showController.js";

const showRouter = express.Router();

showRouter.get('/now-playing', ShowController.getNowPlayingMovies);

showRouter.post('/add', ShowController.addShow);

export default showRouter;