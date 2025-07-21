import axios from "axios";
import Movie from "../../models/Movie/index.js";
import Show from "../../models/Show/index.js";

class ShowController {

    // [GET]: /now-playing
    async getNowPlayingMovies(req, res, next) {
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
    async addShow(req, res, next) {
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
};

export default new ShowController();
