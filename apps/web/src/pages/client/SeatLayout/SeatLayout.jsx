import { assets } from "@/assets/assets";
import BlurCircle from "@/components/BlurCircle";
import Button from "@/components/Button";
import Loading from "@/components/Loading";
import { routesConfig } from "@/configs";
import { isoTimeFormat } from "@/lib/isoTimeFormat";
import { useAppContext } from "@/context/AppContext";
import useTitle from "@/hooks";
import { fetchShow } from "@/services/showService";
import { createBooking, fetchOccupiedSeats } from "@/services/bookingService";

import { ArrowRightIcon, ClockIcon } from "lucide-react";
import { useEffect, useState } from "react";
import toast from "react-hot-toast";
import { useNavigate, useParams } from "react-router";
import { useClerk } from "@clerk/clerk-react";

function SeatLayout() {

    const groupRows = [['A', 'B'], ['C', 'D'], ['E', 'F'], ['G', 'H'], ['I', 'J']];

    useTitle('Movie Ticket Booking - Seats');
    const { user, getToken } = useAppContext();

    const { id, date } = useParams();
    const [show, setShow] = useState(null);
    const [selectedSeats, setSelectedSeats] = useState([]);
    const [selectedTime, setSelectedTime] = useState([]);
    const [occupiedSeats, setOccupiedSeats] = useState([]);

    const navigate = useNavigate();
    const { openSignIn } = useClerk();

    const getShow = async () => {
        try {
            // [GET]: /api/show/:showId
            const data = await fetchShow(id);

            if (data.success) setShow(data);
        } catch (error) {
            console.error(error.message);
        }
    };

    // lấy ra ghế đã đặt
    const getOccupiedSeats = async () => {
        try {
            // [POST]: /api/booking/seats/:showId
            const data = await fetchOccupiedSeats(selectedTime);

            if (data.success) setOccupiedSeats(data.occupiedSeats);
        } catch (error) {
            console.error(error.message);
        }
    };

    const bookTickets = async () => {
        try {
            if (!user) {
                await openSignIn({ fallbackRedirectUrl: window.location.href });
                return;
            }
            if (selectedTime.length === 0 || !selectedSeats.length) return toast.error('Please select a time and seats');

            // [POST]: /api/booking/create
            const data = await createBooking(selectedTime, selectedSeats, getToken);

            if (data.success) {
                toast.success(data.message);
                navigate(routesConfig.myBookingsPage);
            } else {
                toast.error(data.message);
            }
        } catch (error) {
            console.error(error.message);
        }
    };

    // handle click
    const seatClickHandler = (seatId) => {
        if (selectedTime.length === 0) {
            return toast('Please select time first');
        } else if (!selectedSeats.includes(seatId) && selectedSeats.length > 4) {
            return toast('You can only select 5 seats');
        } else if (occupiedSeats.includes(seatId)) {
            return toast.error('This seat is already booked');
        }

        setSelectedSeats(prev => prev.includes(seatId) ? prev.filter(seat => seat !== seatId) : [...prev, seatId]);
    }

    // xử lý tạo UI seats layout
    const renderSeatsHandler = (row, count = 9) => {
        return (
            <div key={row} className="flex gap-2 mt-2">
                <div className="flex flex-wrap items-center justify-center gap-2">
                    {Array.from({ length: count }, (_, i) => {
                        const seatId = `${row}${i + 1}`;
                        return (
                            <button
                                key={seatId}
                                onClick={() => seatClickHandler(seatId)}
                                className={`h-8 w-8 rounded border border-primary/60 cursor-pointer 
                                    ${selectedSeats.includes(seatId) && "bg-primary text-white"} 
                                    ${occupiedSeats.includes(seatId) && 'opacity-50'}`}
                            >
                                {seatId}
                            </button>
                        );
                    })}
                </div>
            </div>
        );
    };

    useEffect(() => {
        if (!id) return;

        getShow({ id, setShow });
    }, [id]);

    useEffect(() => {
        if (!selectedTime || !selectedTime.showId) return;

        getOccupiedSeats({ selectedTime, setOccupiedSeats });
    }, [selectedTime]);

    return show ? (
        <div className="flex flex-col md:flex-row px-6 md:px-16 lg:px-40 py-30 md:pt-50">

            {/* Available Timings */}
            <div className="w-60 bg-primary/10 border border-primary/20 rounded-lg py-10 h-max md:sticky md:top-30">
                <p className="text-lg font-semibold px-6">Available Timings</p>
                <div className="mt-5 space-y-1">
                    {show.dateTime[date]?.map(item => (
                        <div
                            key={item.time}
                            onClick={() => setSelectedTime(item)}
                            className={`flex items-center gap-2 px-6 py-2 w-max rounded-r-md cursor-pointer transition 
                                ${selectedTime?.time === item.time ? "bg-primary text-white" : "hover:bg-primary/20"}`}
                        >
                            <ClockIcon className="w-4 h-4" />
                            <span className="text-sm">{isoTimeFormat(item.time)}</span>
                        </div>
                    ))}
                </div>
            </div>

            {/* Seats Layout */}
            <div className="relative flex-1 flex flex-col items-center max-md:mt-16">

                <BlurCircle top="-100px" left="-100px" />
                <BlurCircle bottom="0" right="0" />

                <h1 className="text-2xl font-semibold mb-4">Select your seat</h1>
                <img src={assets.screenImage} alt="screen" />
                <p className="text-gray-400 text-sm mb-6">SCREEN SIDE</p>

                {/* first seat layout */}
                <div className="flex flex-col items-center mt-10 text-xs text-gray-300">
                    <div className="grid grid-cols-2 md:grid-cols-1 gap-8 md:gap-2 mb-6">
                        {groupRows[0].map(row => renderSeatsHandler(row))}
                    </div>
                </div>

                {/* remainder seats layout */}
                <div className="grid grid-cols-2 gap-11">
                    {groupRows.slice(1).map((group, i) => (
                        <div key={i}>
                            {group.map(row => renderSeatsHandler(row))}
                        </div>
                    ))}
                </div>

                <Button
                    primary
                    rightIcon={<ArrowRightIcon strokeWidth={3} className="w-4 h-4 transition group-hover:translate-x-0.5" />}
                    className="group gap-1 mt-20 px-10 py-3 "
                    onClick={bookTickets}
                >
                    Proceed to Checkout
                </Button>
            </div>

        </div>
    ) : (
        <Loading />
    );
}

export default SeatLayout;
