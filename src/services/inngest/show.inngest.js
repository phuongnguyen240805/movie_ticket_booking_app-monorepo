import { Inngest } from "inngest";
import Show from "../../models/Show.js";
import User from "../../models/User.js";
import sendEmail from "../../configs/nodeMailer.js";

// Create a client to send and receive events
export const inngest = new Inngest({ id: "movie-ticket-bookings" });

// Inngest Function to send reminders
const sendShowReminders = inngest.createFunction(
    { id: "send-show-reminders" },
    { cron: "0 */8 * * *" }, // Every 8 hours
    async ({ step }) => {
        const now = new Date();
        const in8Hours = new Date(now.getTime() + 8 * 60 * 60 * 1000);
        const windowStart = new Date(in8Hours.getTime() - 10 * 60 * 1000);

        // Prepare reminder tasks here
        const reminderTasks = await step.run(
            "prepare-reminder-tasks",
            async () => {
                const shows = await Show.find({
                    showTime: { $gte: windowStart, $lte: in8Hours },
                }).populate('movie');

                const tasks = [];

                for (const show of shows) {
                    if (!show.movie || !show.occupiedSeats) continue;

                    const userIds = [...new Set(Object.values(show.occupiedSeats))];
                    if (userIds.length === 0) continue;

                    const users = await User.find({ _id: { $in: userIds } }).select("name email");

                    for (const user of users) {
                        tasks.push({
                            userEmail: user.email,
                            userName: user.name,
                            movieTitle: show.movie.title,
                            showTime: show.showTime,
                        });
                    }
                }

                return tasks;
            }
        );

        if (reminderTasks.length === 0) return { sent: 0, message: 'No reminders to send.' }

        // Send reminder emails
        const results = await step.run('send-all-reminders', async () => {
            return await Promise.allSettled(
                reminderTasks.map(task => sendEmail({
                    to: task.userEmail,
                    subject: `Reminder: Your movie "${task.movieTitle}" starts soon!`,
                    body: `
                        <div style="font-family: Arial, sans-serif; padding: 20px;">
                            <h2>Xin chào ${task.userName},</h2>
                            <p>Đây là lời nhắc nhanh rằng bạn đã đặt vé xem phim:</p>
                            <h3 style="color: #F84565;">"${task.movieTitle}"</h3>
                            <p>
                                sẽ được chiếu vào <strong>${new Date(task.showTime).toLocaleDateString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' })}</strong> lúc 
                                <strong>${new Date(task.showTime).toLocaleTimeString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' })}</strong>.
                            </p>
                            <p>Phim sẽ bắt đầu trong khoảng <strong>8 giờ nữa</strong> – hãy chuẩn bị sẵn sàng nhé!</p>
                            <br/>
                            <p>Chúc bạn xem phim vui vẻ!<br/> - Nguyễn Xuân Phương</p>
                        </div>
                    `
                }))
            );
        });

        const sent = results.filter(result => result.status === 'fulfilled').length;
        const failed = results.length - sent;

        return {
            sent,
            failed,
            message: `Sent ${sent} reminder(s), ${failed} failed.`
        };
    },
);

// Inggest function to send notifications when a new show is added
const sendNewShowNotifications = inngest.createFunction(
    { id: "send-new-show-notifications" },
    { event: "app/show.added" },
    async (event) => {
        const { movieTitle } = event.data;

        // Fetch all users
        const users = await User.find({});

        // Prepare email tasks
        for (const user of users) {
            const userEmail = user.email;
            const userName = user.name;

            const subject = `🍿 Suất chiếu mới: ${movieTitle}`;
            const body = `
                <div style="font-family: Arial, sans-serif; padding: 20px;">
                    <h2>Xin chào ${userName},</h2>
                    <p>Chúng tôi vừa thêm một suất chiếu mới vào hệ thống:</p>
                    <h3 style="color: #F84565;">"${movieTitle}"</h3>
                    <p>Hãy truy cập website của chúng tôi để đặt vé ngay nhé!</p>
                    <br/>
                    <p>Cảm ơn bạn,<br/> - Nguyễn Xuân Phương</p>
                </div>
            `;

            // send email
            await sendEmail({
                to: userEmail,
                subject,
                body
            });
        };

        return { message: "Notification sent." };
    },
);

export {
    sendShowReminders,
    sendNewShowNotifications,
};