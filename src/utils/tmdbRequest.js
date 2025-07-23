import axios from "axios";

const TMDB_BASE_URL = "https://api.themoviedb.org/3";

const tmdbRequest = axios.create({
    baseURL: TMDB_BASE_URL,
    headers: {
        Authorization: `Bearer ${process.env.TMDB_API_KEY}`
    }
});

export default tmdbRequest;