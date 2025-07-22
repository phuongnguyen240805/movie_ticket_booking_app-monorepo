import { clerkClient } from "@clerk/express";
import Booking from "../models/Booking.js";

class UserController {
    // [GET]: 
    async getUserBookings(req, res) {
        try {
            const user = req.auth().userId;
            const bookings = await Booking.find({ user }).populate({
                path: 'show',
                populate: { path: 'movie' }
            }).sort({ createdAt: 'desc' });

            return res.json({ success: true, bookings });
        } catch (error) {
            console.log(error.message);
            return res.json({ success: true, message: error.message });
        };
    };

    async updateFavorite(req, res) {
        try {
            const { movieId } = req.body;
            const userId = req.auth().userId;

            // get user from clerk
            const user = await clerkClient.users.getUser(userId);
            if (!user.privateMetadata.favorites) user.privateMetadata.favorites = [];

            if (!user.privateMetadata.favorites.includes(movieId)) {
                // add favorite movie
                user.privateMetadata.favorites.push(movieId);
            } else {
                // restore
                user.privateMetadata.favorites = user.privateMetadata.favorites.filter(item => item !== movieId)
            };

            // update favorite movie
            await clerkClient.users.updateUserMetadata(userId, { privateMetadata: user.privateMetadata });

            return res.json({ success: true, message: 'Favorite added successfully' });
        } catch (error) {
            console.log(error.message);
            return res.json({ success: true, message: error.message });
        };
    };
};

export default new UserController();
