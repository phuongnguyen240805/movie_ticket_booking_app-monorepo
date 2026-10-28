import { getVNNowUTC } from "../libs/dateHelper.js";
import Booking from "../models/Booking.js";
import Show from "../models/Show.js";
import User from "../models/User.js";

class AdminController {
    // [GET]: /is-admin (check user is admin)
    async isAdmin(req, res) {
        return res.json({ success: true, isAdmin: true });
    };

    // [GET]: /dashboard
    async getDashboardData(req, res) {
        try {
            const bookings = await Booking.find({ isPaid: true });
            const activeShows = await Show.find({ showDateTime: { $gte: getVNNowUTC() } }).populate('movie');
            const totalUser = await User.countDocuments();

            const dashboardData = {
                totalBookings: bookings.length,
                totalRevenue: bookings.reduce((acc, booking) => acc + booking.amount, 0),
                activeShows,
                totalUser
            };
            
            return res.json({ success: true, dashboardData });
        } catch (error) {
            console.log(error.message);
            return res.json({ success: false, message: error.message });
        };
    };

    // [GET]: /all-shows
    async getAllShows(req, res) {
        try {
            const shows = await Show.find({ showDateTime: { $gte: getVNNowUTC() } }).populate('movie').sort({ showDateTime: 'asc' });

            return res.json({ success: true, shows });
        } catch (error) {
            console.log(error.message);
            return res.json({ success: false, message: error.message });
        };
    };

    // [GET]: /all-bookings
    async getAllBookings(req, res) {
        try {
            const bookings = await Booking.find({}).populate('user').populate({
                path: 'show',
                populate: { path: 'movie' },
            }).sort({ createdAt: 'desc' });

            return res.json({ success: true, bookings });
        } catch (error) {
            console.log(error.message);
            return res.json({ success: false, message: error.message });
        };
    };
};

export default new AdminController();