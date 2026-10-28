import axios from "axios";

const tmdbRequest = axios.create({
    baseURL: process.env.TMDB_BASE_URL || "https://api.themoviedb.org/3",
    headers: {
        Authorization: `Bearer ${process.env.TMDB_API_KEY}`
    }
});

export default tmdbRequest;