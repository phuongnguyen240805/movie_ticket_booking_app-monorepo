import { inngest } from "./inngestClient.js";
import { syncUserCreation, syncUserDeletion, syncUserUpdation, } from "./user.inngest.js";
import { releaseSeatsAndDeleteBooking, sendBookingConfirmationEmail } from "./booking.inngest.js";
import { sendShowReminders, sendNewShowNotifications } from "./show.inngest.js";

// Create a client to send and receive events
export { inngest };

// export future Inngest functions
export const functions = [
    syncUserCreation,
    syncUserDeletion,
    syncUserUpdation,
    releaseSeatsAndDeleteBooking,
    // ========= Send Email ============
    sendBookingConfirmationEmail,
    sendShowReminders,
    sendNewShowNotifications,
];