import axios from "axios";
import Movie from "../../models/Movie/index.js";
import Show from "../../models/Show/index.js";

class ShowController {

    // [GET]: /now-playing
    async getNowPlayingMovies(req, res) {
        try {
            const { data } = await axios.get('https://api.themoviedb.org/3/movie/now_playing', {
                method: 'GET',
                headers: { Authorization: `Bearer ${process.env.TMDB_API_KEY}` }
            });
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
                    axios.get(`https://api.themoviedb.org/3/movie/${movieId}`, {
                        method: 'GET',
                        headers: { Authorization: `Bearer ${process.env.TMDB_API_KEY}` }
                    }),
                    // get credits
                    axios.get(`https://api.themoviedb.org/3/movie/${movieId}/credits`, {
                        method: 'GET',
                        headers: { Authorization: `Bearer ${process.env.TMDB_API_KEY}` }
                    }),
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
            showsInput.forEach(show => {
                const showDate = show.date;
                show.time.forEach(time => {
                    const dateTimeString = `${showDate}T${time}`;
                    showsToCreate.push({
                        movie: movieId,
                        showDateTime: new Date(dateTimeString),
                        showPrice,
                        occupiedSeats: {},
                    });
                });
            });

            if (showsToCreate.length > 0) {
                // Add shows movie to the DB
                await Show.insertMany(showsToCreate);
            };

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
                showDateTime: { $gte: new Date() }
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
                showDateTime: { $gte: new Date() }
            });

            const movie = await Movie.findById(movieId);
            const dateTime = {};

            shows.forEach(show => {
                const date = show.showDateTime.toISOString().split('T')[0];
                if (!dateTime[date]) {
                    dateTime[date] = [];
                };

                dateTime[date].push({
                    time: show.showDateTime,
                    showId: show._id,
                });
            });

            return res.json({ success: true, movie, dateTime });
        } catch (error) {
            console.log(error.message);
            return res.json({ success: false, message: error.message });
        };
    };

};

export default new ShowController();
