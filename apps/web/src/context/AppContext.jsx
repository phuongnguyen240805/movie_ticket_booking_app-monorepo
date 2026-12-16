import axios from "@/services/api";
import { createContext, useCallback, useContext, useEffect, useState } from "react";
import { useAuth, useUser } from "@clerk/clerk-react";
import { useLocation, useNavigate } from "react-router";

import { routesConfig } from "@/configs";
import { fetchIsAdmin, fetchDashboardData, getAllShows, getAllBookings } from "@/services/adminService";
import { fetchNowPlayingMovies, fetchShows } from "@/services/showService";
import { fetchFavoriteMovies, getMyBookings } from "@/services/userService";

// Vite and Vercel forward /api to the backend so browsers use the same origin.

const AppContext = createContext();

function AppProvider({ children }) {

    const image_base_url = import.meta.env.VITE_TMDB_IMAGE_BASE_URL || 'https://image.tmdb.org/t/p/original';
    const trailer_base_url = import.meta.env.VITE_TRAILER_YTB_URL || 'https://www.youtube.com/embed/';

    // ======================= ADMIN API (/api/admin) ==============================
    const [isAdmin, setIsAdmin] = useState(false);
    const [dashboardData, setDashboardData] = useState({});
    const [listShows, setListShows] = useState([]);
    const [listBookings, setListBookings] = useState([]);

    // ======================= SHOW API (/api/show) ==============================
    const [nowPlayingMovies, setNowPlayingMovies] = useState([]);
    const [shows, setShows] = useState([]);
    const [showsLoading, setShowsLoading] = useState(true);
    const [showsError, setShowsError] = useState('');
    const reloadShows = useCallback(() => fetchShows({ setShows, setShowsLoading, setShowsError }), []);

    // ======================= USER API (/api/user) ==============================
    const [favoriteMovies, setFavoriteMovies] = useState([]);
    const [bookings, setBookings] = useState([]);
    const [bookingsLoading, setBookingsLoading] = useState(true);

    // ===================== URL pay ================================

    const [isLoading, setIsLoading] = useState(true);
    const { user, isLoaded: isUserLoaded } = useUser();
    const { getToken } = useAuth();
    const location = useLocation();
    const navigate = useNavigate();

    useEffect(() => {
        if (user) {
            setBookingsLoading(true);
            // Check admin access for every signed-in user, but load admin-only data
            // only after the API confirms the role.
            fetchIsAdmin({ getToken, setIsAdmin, navigate, location, routesConfig });
            // ======================= USER API (/api/user) ==============================
            fetchFavoriteMovies({ getToken, setFavoriteMovies });
            getMyBookings({ getToken, setBookings, setBookingsLoading });
            // ======================= SHOW API (/api/show) ==============================
            fetchNowPlayingMovies({ getToken, setNowPlayingMovies });
        } else if (isUserLoaded) {
            setIsAdmin(false);
            setBookings([]);
            setBookingsLoading(false);
        }
    }, [user, isUserLoaded, getToken, navigate]);

    useEffect(() => {
        if (!user || !isAdmin) {
            setDashboardData({});
            setListShows([]);
            setListBookings([]);
            return;
        }
        fetchDashboardData({ getToken, setDashboardData, setIsLoading });
        getAllShows({ getToken, setListShows, setIsLoading });
        getAllBookings({ getToken, setListBookings, setIsLoading });
    }, [user, isAdmin, getToken]);

    useEffect(() => {
        reloadShows();
    }, [reloadShows]);

    const value = {
        // admin routes 
        isAdmin, listShows, dashboardData, listBookings,
        // show routes
        shows, nowPlayingMovies, showsLoading, showsError, reloadShows,
        // user routes 
        favoriteMovies, bookings, bookingsLoading,
        // generate
        axios, user, isLoading, image_base_url, trailer_base_url, getToken, navigate,
        setFavoriteMovies, 
    };

    return (
        <AppContext.Provider value={value}>
            {children}
        </AppContext.Provider>
    );
};

const useAppContext = () => useContext(AppContext);

// eslint-disable-next-line react-refresh/only-export-components
export { AppContext, AppProvider, useAppContext };
