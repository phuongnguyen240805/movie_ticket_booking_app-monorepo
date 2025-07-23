import Booking from "../models/Booking.js";
import Show from "../models/Show.js";

class BookingController {

    // Kiểm tra chỗ ngồi còn trống hay ko
    async checkSeatAvailability(showId, selectedSeats) {
        try {
            const showData = await Show.findById(showId);
            if (!showData) return false;

            const occupiedSeats = showData.occupiedSeats;
            const isAnySeatTaken = selectedSeats.some(seat => occupiedSeats[seat]);

            return !isAnySeatTaken;
        } catch (error) {
            console.log(error.message);
            return false;
        };
    };

    // [PORT]: /create
    async createBooking(req, res) {
        try {
            const { userId } = req.auth();
            const { showId, selectedSeats } = req.body;
            const { origin } = req.headers;

            // Kiểm tra nếu còn chỗ ngồi của show đc chọn
            const isAvailable = await checkSeatAvailability(showId, selectedSeats);
            if (!isAvailable) return res.json({ success: false, message: 'Selected Seats are not available' });

            // Get show detail
            const showData = await Show.findById(showId).populate('movie');

            // Create a new booking
            const booking = await Booking.create({
                user: userId,
                show: showId,
                amount: showData.showPrice * selectedSeats.length,
                bookedSeats: selectedSeats,
            });

            selectedSeats.forEach(seat => {
                showData.occupiedSeats[seat] = userId;
            });

            showData.markModified('occupiedSeats');
            await showData.save();

            // Stripe Gateway Initialize
            return res.json({ success: true, message: 'Booked succesfully', bookingData: booking });
        } catch (error) {
            console.log(error.message);
            return res.json({ success: false, message: error.message });
        };
    };

    // [GET]: /seats/:showId
    async getOccupiedSeat(req, res) {
        try {
            const { showId } = req.params;
            const showData = await Show.findById(showId);
            const occupiedSeats = Object.keys(showData.occupiedSeats);

            return res.json({ success: true, occupiedSeats });
        } catch (error) {
            console.log(error.message);
            return res.json({ success: false, message: error.message });
        };
    };
};

export default new BookingController();
