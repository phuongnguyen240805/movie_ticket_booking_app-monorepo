// Opt-in fixture mode only; never imported into a production database.
export const demoMovies = [
    { _id: 'demo-1', title: 'Hành trình điện ảnh', overview: 'Dữ liệu minh họa để kiểm tra monorepo và cache offline.',
        genres: [{ id: 12, name: 'Adventure' }], casts: [], release_date: '2026-10-01', runtime: 110, vote_average: 8 },
    { _id: 'demo-2', title: 'Một ngày cuối tuần', overview: 'Chạy API demo mà không cần MongoDB, Clerk hoặc Stripe.',
        genres: [{ id: 35, name: 'Comedy' }], casts: [], release_date: '2026-10-15', runtime: 95, vote_average: 7.5 },
];

export function demoRoutes(app) {
    app.get('/api/show/all', (_req, res) => res.json({ success: true, shows: demoMovies }));
    app.get('/api/show/:movieId', (req, res) => {
        const movie = demoMovies.find(item => item._id === req.params.movieId);
        if (!movie) return res.status(404).json({ success: false, message: 'Movie not found' });
        res.json({ success: true, movie, dateTime: {}, trailer: [] });
    });
    app.use('/api', (_req, res) => res.status(503).json({ success: false,
        message: 'Demo mode: authentication, bookings, payments and administration are disabled.' }));
}
