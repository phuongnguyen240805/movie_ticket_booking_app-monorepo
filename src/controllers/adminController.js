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
            const activeShows = await Show.find({ showDateTime: { $gte: new Date() } }).populate('movie');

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

};

export default new AdminController();