export async function getMongoCatalog() {
    const { default: Show } = await import('../models/Show.js');
    const shows = await Show.find({ showDateTime: { $gte: new Date() } })
        .populate('movie').sort({ showDateTime: 'asc' }).lean();
    return [...new Map(shows.filter(show => show.movie)
        .map(show => [String(show.movie._id), show.movie])).values()];
}
