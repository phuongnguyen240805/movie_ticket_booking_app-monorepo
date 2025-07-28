import Movie from "../models/Movie.js";
import Show from "../models/Show.js";
import { convertVNTimeToUTC, getVNNowUTC, toVNDateTime } from "../libs/dateHelper.js";
import tmdbRequest from "../utils/tmdbRequest.js";
import { inngest } from "../services/inngest/show.inngest.js";

class ShowController {

    // [GET]: /now-playing
    async getNowPlayingMovies(req, res) {
        try {
            const { data } = await tmdbRequest.get('/movie/now_playing');
            const movies = data.results;

            return res.json({ success: true, movies });
        } catch (error) {
            console.log(error.message);
            return res.json({ success: false, message: error.message });
        };
    };

    // [PORT]: /add
    async addShow(req, res) {
        try {
            const { movieId, showsInput, showPrice } = req.body;
            let movie = await Movie.findById(movieId);

            if (!movie) {
                // Fetch movie details and credits from TMDB API
                const [movieDetailsResponse, movieCreditsResponse] = await Promise.all([
                    // get details
                    tmdbRequest.get(`/movie/${movieId}`),
                    // get credits
                    tmdbRequest.get(`/movie/${movieId}/credits`),
                ]);
                const movieApiData = movieDetailsResponse.data;
                const movieCreditsData = movieCreditsResponse.data;
                const movieDetails = {
                    _id: movieId,
                    title: movieApiData.title,
                    overview: movieApiData.overview,
                    poster_path: movieApiData.poster_path,
                    backdrop_path: movieApiData.backdrop_path,
                    genres: movieApiData.genres,
                    casts: movieCreditsData.cast,
                    release_date: movieApiData.release_date,
                    original_language: movieApiData.original_language,
                    tagline: movieApiData.tagline || "",
                    vote_average: movieApiData.vote_average,
                    runtime: movieApiData.runtime,
                };

                // Add movie to the DB
                movie = await Movie.create(movieDetails);
            };

            // =========================================
            const showsToCreate = [];
            for (const show of showsInput) {
                const showDate = show.date;
                for (const time of show.time) {
                    const dateTimeString = `${showDate}T${time}`;
                    const showDateTime = convertVNTimeToUTC(dateTimeString);

                    const exists = await Show.findOne({ movie: movieId, showDateTime });
                    if (exists) continue;

                    const showInfo = {
                        movie: movieId,
                        showDateTime,
                        showPrice,
                        occupiedSeats: {},
                    };
                    showsToCreate.push(showInfo);
                }
            }

            if (showsToCreate.length > 0) {
                // Add shows movie to the DB
                await Show.insertMany(showsToCreate);
            };

            // Trigger Inngest event
            await inngest.send({
                name: "app/show.added",
                data: { movieTitle: movie.title },
            });

            return res.json({ success: true, message: 'Show Added successfully.' });

        } catch (error) {
            console.log(error.message);
            return res.json({ success: false, message: error.message });
        };
    };

    // [GET]: /all
    async getShows(req, res) {
        // Get all shows from the DB
        try {
            // find upcoming shows (Lấy tất cả suất chiếu từ hiện tại trở đi)
            const upcomingShows = await Show.find({
                showDateTime: { $gte: getVNNowUTC() }
            }).populate('movie').sort({ showDateTime: 'asc' });

            // filter unique movies
            const uniqueMovies = new Set(upcomingShows.map(show => show.movie));

            return res.json({ success: true, shows: Array.from(uniqueMovies) });
        } catch (error) {
            console.log(error.message);
            return res.json({ success: false, message: error.message });
        };
    };

    // [GET]: /:movieId
    async getShow(req, res) {
        // Get a single show from the DB
        try {
            const { movieId } = req.params;
            // Lấy tất cả suất chiếu từ hiện tại trở đi
            const shows = await Show.find({
                movie: movieId,
                showDateTime: { $gte: getVNNowUTC() }
            });

            // get movie trailer from TMDB
            const trailer = await tmdbRequest.get(`/movie/${movieId}/videos`);

            const movie = await Movie.findById(movieId);
            const dateTime = {};

            shows.forEach(show => {
                const date = show.showDateTime.toISOString().split('T')[0];
                if (!dateTime[date]) {
                    dateTime[date] = [];
                };

                dateTime[date].push({
                    time: toVNDateTime(show.showDateTime),
                    showId: show._id,
                });
            });

            return res.json({ success: true, movie, dateTime, trailer: trailer.data.results });
        } catch (error) {
            console.log(error.message);
            return res.json({ success: false, message: error.message });
        };
    };

};

export default new ShowController();
