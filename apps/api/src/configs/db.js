import mongoose from "mongoose";

const connectDB = async () => {
    try {
        mongoose.connection.on('connected', () => console.log('DB connected'));
        await mongoose.connect(`${process.env.MONGODB_URI}/Movie_Ticket_Bookings_App-Atlas`);
    } catch (error) {
        console.log('Connect error: ', error.message);
    }
};

export default connectDB;