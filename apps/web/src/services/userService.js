import axios from "./api";
import toast from "react-hot-toast";
import api from "./api";

// [GET]: /api/user/favorites
export const fetchFavoriteMovies = async ({ getToken, setFavoriteMovies }) => {
    try {
        const { data } = await axios.get('/api/user/favorites', {
            headers: { Authorization: `Bearer ${await getToken()}` }
        });

        data.success && Array.isArray(data.movies)
            ? setFavoriteMovies(data.movies)
            : toast.error(data.message || 'Unable to load favorites');
    } catch (error) {
        console.error(error.message);
    }
};

// [GET]: /api/user/bookings
export const getMyBookings = async ({ getToken, setBookings, setBookingsLoading }) => {
    try {
        const { data } = await axios.get('/api/user/bookings', {
            headers: { Authorization: `Bearer ${await getToken()}` }
        });

        if (data.success) setBookings(data.bookings);
    } catch (error) {
        console.error(error.message);
    } finally {
        setBookingsLoading?.(false);
    }
};

export const downloadBookingReceipt = async (bookingId, getToken) => {
    const blob = await api.getBookingReceipt(bookingId, await getToken());
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `receipt-${bookingId}.pdf`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
};

// [POST]: /api/user/update-favorite
export const updateFavorite = async (id, getToken) => {
    try {
        const { data } = await axios.post('/api/user/update-favorite', { movieId: id }, {
            headers: { Authorization: `Bearer ${await getToken()}` }
        });

        return data;
    } catch (error) {
        console.error(error.message);
    }
};
