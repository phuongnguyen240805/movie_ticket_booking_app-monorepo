import express from 'express';
import { randomUUID } from 'node:crypto';
import { AppError, minorUnits } from '../repositories/postgres.js';
import { convertVNTimeToUTC, toVNDateTime } from '../libs/dateHelper.js';
import { createBookingReceipt } from '../utils/bookingReceipt.js';

export function createRoutes(repository,{payments,tmdb,authorize}) {
    const router=express.Router();
    const run=handler=>async(req,res,next)=>{try{await handler(req,res);}catch(error){next(error);}};
    const auth=admin=>async(req,res,next)=>{
        try {
            const actor=await authorize(req,admin);
            if(!actor?.userId)throw new AppError(401,'UNAUTHENTICATED','Sign in to continue');
            req.actor=actor;
            next();
        } catch(error) {next(error);}
    };
    router.get('/show/all',run(async(req,res)=>res.json({success:true,shows:await repository.getCatalog()})));
    const details=run(async(req,res)=>{
        const movie=await repository.getMovie(req.params.movieId);
        if(!movie)throw new AppError(404,'MOVIE_NOT_FOUND','Movie not found');
        const shows=await repository.movieShows(req.params.movieId);
        const dateTime={};
        for(const show of shows){const date=show.showDateTime.toISOString().split('T')[0];(dateTime[date]??=[]).push({time:toVNDateTime(show.showDateTime),showId:show._id});}
        // Catalog data remains available if trailer provider is unavailable.
        let trailer=[];try{trailer=(await tmdb.get(`/movie/${req.params.movieId}/videos`)).data.results;}catch{/* optional media */}
        res.json({success:true,movie,dateTime,trailer});
    });
    router.get('/show/now-playing',auth(true),run(async(req,res)=>res.json({success:true,movies:(await tmdb.get('/movie/now_playing')).data.results})));
    router.post('/show/add',auth(true),run(async(req,res)=>{
        const {movieId,showsInput,showPrice}=req.body;
        if(!movieId||!Array.isArray(showsInput)||!showsInput.length||showsInput.length>100)throw new AppError(400,'INVALID_SHOW','Show schedule is required');
        minorUnits(showPrice);
        const dates=[];
        for(const s of showsInput){
            if(!/^\d{4}-\d{2}-\d{2}$/.test(s.date)||!Array.isArray(s.time)||!s.time.length)throw new AppError(400,'INVALID_SHOW','Invalid show schedule');
            for(const time of s.time){
                if(!/^([01]\d|2[0-3]):[0-5]\d$/.test(time))throw new AppError(400,'INVALID_SHOW','Invalid show time');
                const date=convertVNTimeToUTC(`${s.date}T${time}`);
                if(!Number.isFinite(date.getTime())||date<=new Date())throw new AppError(400,'INVALID_SHOW','Show must be in the future');
                dates.push(date);
            }
        }
        let movie=await repository.getMovie(String(movieId));
        if(!movie){const [details,credits]=await Promise.all([tmdb.get(`/movie/${movieId}`),tmdb.get(`/movie/${movieId}/credits`)]);movie={...details.data,_id:String(movieId),casts:credits.data.cast};}
        const added=await repository.addShows(movie,dates,showPrice);
        if(!added)throw new AppError(409,'SHOW_ALREADY_SCHEDULED','These showtimes already exist; choose another date or time.');
        res.json({success:true,message:`Added ${added} showtime${added===1?'':'s'}.`});
    }));
    router.get('/show/:movieId',details);
    router.get('/v2/movies/:movieId',details);
    router.get('/v2/movies/:movieId/shows',run(async(req,res)=>res.json({success:true,shows:await repository.movieShows(req.params.movieId)})));
    router.get('/booking/seats/:showId',run(async(req,res)=>{
        const show=await repository.loadShow(req.params.showId);
        if(!show)throw new AppError(404,'SHOW_NOT_FOUND','Show not found');
        res.json({success:true,occupiedSeats:Object.keys(show.occupiedSeats)});
    }));
    const booking=run(async(req,res)=>{
        const key=req.get('Idempotency-Key')||(req.path==='/booking/create'?randomUUID():undefined);
        const item=await repository.reserve(req.actor.userId,req.body.showId,req.body.selectedSeats,key);
        const session=await payments.checkout(item._id,{returnUrl:req.body.returnUrl});
        if(session.status!=='open'||typeof session.url!=='string')throw new AppError(409,'CHECKOUT_CLOSED','Checkout is closed; refresh your bookings');
        res.json({success:true,message:'Booking created successfully',bookingId:item._id,holdExpiresAt:item.holdExpiresAt,checkoutUrl:session.url});
    });
    router.post(['/booking/create','/v2/bookings'],auth(false),booking);
    router.get(['/user/bookings','/v2/me/bookings'],auth(false),run(async(req,res)=>{
        const bookings=await repository.listBookings(req.actor.userId);
        // Stripe is a fallback reconciliation path; webhook delivery is the primary
        // payment signal. Never hold the bookings page open while making serial
        // network requests to Stripe for every pending booking.
        res.json({success:true,bookings});
        void payments.reconcilePendingBookings(req.actor.userId).catch(error=>
            console.error('Background booking reconciliation failed',error.code||error.name));
    }));
    router.get('/v2/me/bookings/:bookingId/receipt/base64',auth(false),run(async(req,res)=>{
        const receipt=await repository.paidReceipt(req.params.bookingId,req.actor.userId);
        if(!receipt)throw new AppError(404,'RECEIPT_NOT_FOUND','Paid receipt not found');
        const {pdf}=createBookingReceipt(receipt.booking,receipt.recipient);
        res.set('Cache-Control','private, no-store').json({
            success:true,
            filename:`receipt-${receipt.booking._id}.pdf`,
            contentBase64:pdf.toString('base64'),
        });
    }));
    router.get('/v2/me/bookings/:bookingId/receipt',auth(false),run(async(req,res)=>{
        const receipt=await repository.paidReceipt(req.params.bookingId,req.actor.userId);
        if(!receipt)throw new AppError(404,'RECEIPT_NOT_FOUND','Paid receipt not found');
        const {pdf}=createBookingReceipt(receipt.booking,receipt.recipient);
        res.set({
            'Content-Type':'application/pdf',
            'Content-Disposition':`attachment; filename="receipt-${receipt.booking._id}.pdf"`,
            'Cache-Control':'private, no-store',
        }).send(pdf);
    }));
    router.get(['/user/favorites','/v2/me/favorites'],auth(false),run(async(req,res)=>res.json({success:true,movies:await repository.favorites(req.actor.userId)})));
    router.post('/user/update-favorite',auth(false),run(async(req,res)=>{
        const result=await repository.setFavorite(req.actor.userId,req.body.movieId);
        res.json({success:true,message:'Favorite updated successfully',...result});
    }));
    router.put('/v2/me/favorites/:movieId',auth(false),run(async(req,res)=>{
        const {favorite,version}=req.body;
        if(typeof favorite!=='boolean'||(version!==undefined&&(!Number.isSafeInteger(version)||version<0)))throw new AppError(400,'INVALID_FAVORITE','favorite must be boolean and version must be a nonnegative integer');
        res.json({success:true,...await repository.setFavorite(req.actor.userId,req.params.movieId,favorite,version)});
    }));
    router.get('/admin/is-admin',auth(true),run(async(req,res)=>res.json({success:true,isAdmin:true})));
    router.get('/admin/dashboard',auth(true),run(async(req,res)=>res.json({success:true,dashboardData:await repository.dashboard()})));
    router.get('/admin/all-shows',auth(true),run(async(req,res)=>res.json({success:true,shows:await repository.allShows()})));
    router.get('/admin/all-bookings',auth(true),run(async(req,res)=>res.json({success:true,bookings:await repository.listBookings()})));
    return router;
}
