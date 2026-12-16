import type { AssistantFeedback, AssistantFeedbackStore } from '@movie/domain';
import type { SqlDatabase } from './catalogStore';

interface FeedbackRow {
  movie_id: string;
  genres: string;
  time_window: string | null;
  seat_zone: string;
  sentiment: number;
  created_at: string;
}

function validate(feedback: AssistantFeedback): void {
  if (!feedback || typeof feedback.movieId !== 'string' || !feedback.movieId ||
      !Array.isArray(feedback.genres) || feedback.genres.some(genre => typeof genre !== 'string') ||
      !['front', 'middle', 'back', 'any'].includes(feedback.seatZone) ||
      ![1, -1].includes(feedback.sentiment) || !Number.isFinite(Date.parse(feedback.createdAt)) ||
      (feedback.timeWindow !== null && !['morning', 'afternoon', 'evening', 'late'].includes(feedback.timeWindow))) {
    throw new Error('Invalid local assistant feedback');
  }
}

function fromRow(row: FeedbackRow): AssistantFeedback {
  let genres: unknown;
  try { genres = JSON.parse(row.genres); } catch { throw new Error('Invalid local assistant feedback genres'); }
  const feedback = {
    movieId: row.movie_id,
    genres: genres as string[],
    timeWindow: row.time_window as AssistantFeedback['timeWindow'],
    seatZone: row.seat_zone as AssistantFeedback['seatZone'],
    sentiment: row.sentiment as AssistantFeedback['sentiment'],
    createdAt: row.created_at,
  };
  validate(feedback);
  return feedback;
}

/** Stores only explicit assistant feedback in the device's SQLite database. */
export class AssistantFeedbackStoreSqlite implements AssistantFeedbackStore {
  constructor(private readonly db: SqlDatabase) {}

  async initialize(): Promise<void> {
    await this.db.execAsync(`CREATE TABLE IF NOT EXISTS assistant_feedback (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      movie_id TEXT NOT NULL,
      genres TEXT NOT NULL,
      time_window TEXT,
      seat_zone TEXT NOT NULL,
      sentiment INTEGER NOT NULL CHECK (sentiment IN (-1, 1)),
      created_at TEXT NOT NULL
    ); CREATE INDEX IF NOT EXISTS assistant_feedback_created_at ON assistant_feedback(created_at);`);
  }

  async read(): Promise<AssistantFeedback[]> {
    const rows = await this.db.getAllAsync<FeedbackRow>(
      'SELECT movie_id,genres,time_window,seat_zone,sentiment,created_at FROM assistant_feedback ORDER BY created_at DESC');
    return rows.map(fromRow);
  }

  async add(feedback: AssistantFeedback): Promise<void> {
    validate(feedback);
    await this.db.runAsync(
      'INSERT INTO assistant_feedback (movie_id,genres,time_window,seat_zone,sentiment,created_at) VALUES (?,?,?,?,?,?)',
      feedback.movieId, JSON.stringify(feedback.genres), feedback.timeWindow, feedback.seatZone, feedback.sentiment, feedback.createdAt,
    );
  }

  async clear(): Promise<void> {
    await this.db.runAsync('DELETE FROM assistant_feedback');
  }
}
