import { Inngest } from "inngest";
import User from "../models/User.js";
import Booking from "../models/Booking.js"
import sendEmail from "../configs/nodeMailer.js";
import { toVNDateTime } from "../libs/dateHelper.js";
import Show from "../models/Show.js";

// Create a client to send and receive events
export const inngest = new Inngest({ id: "movie-ticket-bookings" });

// Inngest function to save user data to a database
const syncUserCreation = inngest.createFunction(
    { id: "sync-user-from-clerk" },
    { event: "clerk/user.created" },
    async ({ event }) => {
        try {
            const {
                id,
                first_name,
                last_name,
                email_addresses,
                image_url,
            } = event.data;
            const userData = {
                _id: id,
                email: email_addresses[0].email_address,
                name: first_name + ' ' + last_name,
                image: image_url
            };
            await User.create(userData);
        } catch (error) {
            console.error("Error creating user:", error.message);
        }
    },
);

// Inngest function to delete user from database
const syncUserDeletion = inngest.createFunction(
    { id: "delete-user-with-clerk" },
    { event: "clerk/user.deleted" },
    async ({ event }) => {
        try {
            const { id } = event.data;
            await User.findByIdAndDelete(id);
        } catch (error) {
            console.error("Error deleting user:", error.message);
        }
    },
);

// Inngest function to update user from database by id
const syncUserUpdation = inngest.createFunction(
    { id: "update-user-from-clerk" },
    { event: "clerk/user.updated" },
    async ({ event }) => {
        try {
            const {
                id,
                first_name,
                last_name,
                email_addresses,
                image_url,
            } = event.data;
            const userData = {
                _id: id,
                email: email_addresses[0].email_address,
                name: first_name + ' ' + last_name,
                image: image_url
            };
            await User.findByIdAndUpdate(id, userData);
        } catch (error) {
            console.error("Error updating user:", error.message);
        }
    },
);

// Inngest Function to cancel booking and release seats of show after 10 minutes of booking created if payment is not made
const releaseSeatsAndDeleteBooking = inngest.createFunction(
    { id: 'release-seats-delete-booking' },
    { event: 'app/checkpayment' },
    async ({ event, step }) => {
        const tenMinutesLater = new Date(Date.now() + 10 * 60 * 1000);
        await step.sleepUntil('wait-for-10-minutes', tenMinutesLater);

        await step.run('check-payment-status', async () => {
            const bookingId = event.data.bookingId;
            const booking = await Booking.findById(bookingId);

            // If payment is not made, release seats and delete booking
            if (!booking.isPaid) {
                const show = await Show.findById(booking.show);
                booking.bookedSeats.forEach((seat) => {
                    delete show.occupiedSeats[seat];
                });
                show.markModified('occupiedSeats');
                await show.save();
                await Booking.findByIdAndDelete(booking._id);
            }
        });
    },
);

// Inngest Function to send email when user books a show
const sendBookingConfirmationEmail = inngest.createFunction(
    { id: "send-booking-confirmation-email" },
    { event: "app/show.booked" },
    async ({ event }) => {
        const { bookingId } = event.data;

        const booking = await Booking.findById(bookingId).populate({
            path: 'show',
            populate: { path: "movie", model: "Movie" }
        }).populate('user');

        await sendEmail({
            to: booking.user.email,
            subject: `Xác nhận thanh toán: Đặt vé "${booking.show.movie.title}" thành công!`,
            body: `<div style="font-family: Arial, sans-serif; line-height: 1.5;">
                <h2>Xin chào ${booking.user.name},</h2>
                <p>Bạn đã đặt vé thành công cho bộ phim <strong style="color: #F84565;">"${booking.show.movie.title}"</strong>.</p>
                <p>
                    <strong>Ngày chiếu:</strong> ${toVNDateTime(booking.show.showDateTime)}<br/>
                    <strong>Giờ chiếu:</strong> ${toVNDateTime(booking.show.showDateTime)}
                </p>
                <p>Chúc bạn xem phim vui vẻ! 🍿</p>
                <p>Cảm ơn bạn đã đặt vé tại hệ thống của tôi!<br/> - Nguyễn Xuân Phương</p>
            </div>`
        });
    }
);

// export future Inngest functions
export const functions = [
    syncUserCreation,
    syncUserDeletion,
    syncUserUpdation,
    releaseSeatsAndDeleteBooking,
    sendBookingConfirmationEmail,
    // sendShowReminders,
];