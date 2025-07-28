import { inngest } from "../services/inngest/booking.inngest.js";
import Booking from "../models/Booking.js";
import Show from "../models/Show.js";
import stripe from "stripe";

// Kiểm tra chỗ ngồi còn trống hay ko
async function checkSeatAvailability(showId, selectedSeats) {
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
class BookingController {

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
            if (!showData) return res.json({ success: false, message: 'Show not found' });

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
            const stripeInstance = new stripe(process.env.STRIPE_SECRET_KEY);

            // Creating line items for Stripe
            const line_items = [{
                price_data: {
                    currency: 'usd',
                    product_data: {
                        name: showData.movie.title,
                    },
                    unit_amount: Math.floor(booking.amount * 100), // Convert to cents
                },
                quantity: 1,
            }];

            // create session payment
            const session = await stripeInstance.checkout.sessions.create({
                success_url: `${origin}/my-bookings`,
                cancel_url: `${origin}/my-bookings`,
                line_items,
                mode: 'payment',
                metadata: {
                    bookingId: booking._id.toString(),
                },
                expires_at: Math.floor(Date.now() / 1000) + 30 * 60, // 30 minutes expiration
            });

            booking.paymentLink = session.url;
            await booking.save();

            // Run Inngest Scheduler Function to check payment status after 10 minutes
            await inngest.send({
                name: "app/checkpayment",
                data: {
                    bookingId: booking._id.toString(),
                }
            });

            return res.json({ success: true, message: 'Booking created successfully' });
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
