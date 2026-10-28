import { describe, expect, it } from 'vitest';
// @ts-expect-error standalone migration CLI is JavaScript
import { verifySnapshots } from '../scripts/migration/verify-snapshot.mjs';

const source = {
  movies: [{ _id: '42', title: 'Phim', casts: [{ name: 'B' }, { name: 'A' }], optional: null }],
  shows: [{ _id: { $oid: 'old-show-id' }, movie: '42', occupiedSeats: { A1: 'user_1' } }],
  bookings: [{ _id: 'booking-1', amount: 12.5, isPaid: true, bookedSeats: ['A1', 'A2'] }],
  users: [{ _id: 'user_1', name: 'Người dùng' }],
  favorites: [{ userId: 'user_1', movieId: '42' }],
};

describe('migration preservation gate', () => {
  it('allows object key reordering but preserves arrays and all legacy fields', () => {
    const target = structuredClone(source);
    target.users[0] = { name: 'Người dùng', _id: 'user_1' };
    expect(verifySnapshots(source, target).passed).toBe(true);
  });
  it('detects money, cast order, missing fields, extra records and lost Clerk favorites', () => {
    const target = structuredClone(source);
    target.movies[0].casts.reverse();
    target.bookings[0].amount = 13;
    target.favorites = [];
    target.users.push({ _id: 'other', name: 'Other' });
    const report = verifySnapshots(source, target);
    expect(report.passed).toBe(false);
    expect(report.collections.find((row: { collection: string }) => row.collection === 'movies').changed).toBe(1);
    expect(report.collections.find((row: { collection: string }) => row.collection === 'favorites').missing).toBe(1);
    const missingField = structuredClone(source);
    delete (missingField.movies[0] as { optional?: null }).optional;
    expect(verifySnapshots(source, missingField).passed).toBe(false);
  });
  it('fails on missing collections and duplicate IDs instead of silently dropping data', () => {
    expect(() => verifySnapshots({ ...source, favorites: undefined }, source)).toThrow('Missing collection');
    expect(() => verifySnapshots({ ...source, movies: [...source.movies, source.movies[0]] }, source)).toThrow('Duplicate');
  });
});
