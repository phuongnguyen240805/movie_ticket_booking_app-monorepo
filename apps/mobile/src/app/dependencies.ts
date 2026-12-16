import * as SQLite from 'expo-sqlite';
import { createCatalogClient } from '@movie/api-client';
import { GetMovies, RefreshMovies } from '@movie/domain';
import { CatalogStore } from '../data/local/catalogStore';
import { ScreeningCacheStore } from '../data/local/screeningCacheStore';
import { AssistantFeedbackStoreSqlite } from '../data/local/assistantFeedbackStore';
import { OfflineMovieRepository } from '../data/repositories/OfflineMovieRepository';

export async function createDependencies() {
  const apiUrl = process.env.EXPO_PUBLIC_API_URL;
  if (!apiUrl) throw new Error('Thiếu EXPO_PUBLIC_API_URL. Tạo apps/mobile/.env theo .env.example.');
  const client = createCatalogClient(apiUrl);
  const db = await SQLite.openDatabaseAsync('movie-booking-public-catalog.db');
  const store = new CatalogStore(db);
  await store.initialize();
  const screeningDb = await SQLite.openDatabaseAsync('movie-booking-screenings.db');
  const screeningCache = new ScreeningCacheStore(screeningDb);
  await screeningCache.initialize();
  const feedbackDb = await SQLite.openDatabaseAsync('movie-booking-assistant-profile.db');
  const assistantFeedback = new AssistantFeedbackStoreSqlite(feedbackDb);
  await assistantFeedback.initialize();
  const repository = new OfflineMovieRepository(store, client);
  return { getMovies: new GetMovies(repository), refreshMovies: new RefreshMovies(repository), screeningCache, assistantFeedback };
}
