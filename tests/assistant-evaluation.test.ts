import { readFileSync, statSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { normalizeAssistantText, parsePartySize, parseScreeningPreferences } from '../apps/mobile/src/presentation/screeningAssistant';
import { assistantModelTrainingExamples, inferAssistantLanguage, normalizeModelText, type AssistantIntent } from '../apps/mobile/src/presentation/screeningLanguageModel';

type EvaluationRow = {
  schemaVersion?: 1; utteranceId?: string; groupId?: string;
  source: 'human' | 'synthetic'; split: 'train' | 'test'; text: string;
  intent: AssistantIntent; movieTitle?: string | null; genres: string[]; excludedGenres: string[]; budget?: number | null;
  seatZone: string; timeWindow: string | null; day: string | null; specificDate?: string | null; hourFrom: number | null; partySize: number | null;
};
type Prediction = Omit<EvaluationRow, 'source' | 'split' | 'text' | 'schemaVersion' | 'utteranceId' | 'groupId'> & { confidence: number };
const genreAliases: Record<string, string[]> = {
  action: ['hanh dong', 'action', 'vo thuat'], comedy: ['hai huoc', 'comedy', 'phim hai'], romance: ['lang man', 'tinh cam', 'romance'],
  horror: ['kinh di', 'horror', 'ma'], animation: ['hoat hinh', 'animation'], family: ['gia dinh', 'family', 'tre em'],
  thriller: ['giat gan', 'thriller', 'gay can'], drama: ['tam ly', 'chinh kich', 'drama'], adventure: ['phieu luu', 'adventure'],
  documentary: ['tai lieu', 'documentary'], 'science fiction': ['khoa hoc vien tuong', 'science fiction'],
};
const canonical = (value: string | null | undefined) => value === 'any' || value === undefined ? null : value;
const setGenres = (row: Pick<EvaluationRow, 'genres' | 'excludedGenres'>) => new Set([...row.genres.map(genre => `+${genre}`), ...row.excludedGenres.map(genre => `-${genre}`)]);

function rulePrediction(text: string): Prediction {
  const query = normalizeModelText(text);
  const genres: string[] = [];
  const excludedGenres: string[] = [];
  for (const [genre, aliases] of Object.entries(genreAliases)) for (const alias of aliases) {
    const index = query.indexOf(alias);
    if (index < 0) continue;
    const prefix = query.slice(Math.max(0, index - 32), index);
    const target = /(?:khong|khong thich|khong muon|tru|ngoai tru)(?:\s+\w+){0,2}\s*$/.test(prefix) ? excludedGenres : genres;
    target.push(genre);
    break;
  }
  const party = parsePartySize(query);
  const budgetMatch = query.match(/(?:duoi|toi da|khong qua|ngan sach|budget|under|below)\s*\$?\s*(\d+(?:[.,]\d+)?)(?!\s*(?:k|nghin|ngan))/);
  const budget = budgetMatch ? Number(budgetMatch[1].replace(',', '.')) : null;
  const hour = query.match(/(?:sau|tu|luc|khoang)?\s*(\d{1,2})(?::(\d{2}))?\s*(?:gio|h|g)(?:\s*(sang|chieu|toi))?/);
  let hourFrom = hour ? Number(hour[1]) : null;
  if (hourFrom !== null && ['toi', 'chieu'].includes(hour?.[3] || '') && hourFrom < 12) hourFrom += 12;
  const day = /cuoi tuan|thu bay|chu nhat/.test(query) ? 'weekend' : /ngay mai|toi mai/.test(query) ? 'tomorrow' : /hom nay|toi nay/.test(query) ? 'today' : null;
  const timeWindow = /sang som|buoi sang|sang$/.test(query) ? 'morning' : /buoi chieu|chieu nay/.test(query) ? 'afternoon' : /toi nay|buoi toi|toi mai/.test(query) ? 'evening' : /dem muon|khuya/.test(query) ? 'late' : null;
  const seatZone = /hang sau|phia sau|cuoi rap|xa man hinh/.test(query) ? 'back' : /hang dau|phia truoc|gan man hinh/.test(query) ? 'front' : /ghe giua|hang giua|trung tam/.test(query) ? 'middle' : 'any';
  const scheduleSignal = day !== null || hourFrom !== null || /suat chieu|lich chieu/.test(query);
  const intent: AssistantIntent = scheduleSignal ? 'find_screening' : /ghe|cho ngoi|cho nao|ngoi can nhau/.test(query) ? 'find_seats' : /goi y|gioi thieu|phim nao|xem gi/.test(query) ? 'recommend_movie' : 'unknown';
  return { intent, confidence: intent === 'unknown' ? 0.2 : 0.8, movieTitle: null, genres: [...new Set(genres)], excludedGenres: [...new Set(excludedGenres)], budget, seatZone, timeWindow, day, specificDate: parseScreeningPreferences(text).specificDate, hourFrom, partySize: party };
}

function modelPrediction(text: string): Prediction {
  const result = inferAssistantLanguage(text);
  return { intent: result.intent, confidence: result.confidence, movieTitle: null, genres: result.genres, excludedGenres: result.excludedGenres, budget: null, seatZone: result.seatZone,
    timeWindow: result.timeWindow, day: null, specificDate: null, hourFrom: null, partySize: null };
}

function combinedPrediction(text: string): Prediction {
  const parsed = parseScreeningPreferences(text);
  const strictCount = parsePartySize(text);
  return { intent: parsed.intent, confidence: parsed.confidence, movieTitle: null, genres: parsed.genres, excludedGenres: parsed.excludedGenres, budget: parsed.maxPrice, seatZone: parsed.seatZone,
    timeWindow: parsed.timeWindow, day: parsed.day, specificDate: parsed.specificDate, hourFrom: strictCount ? parsed.hourFrom : parsed.hourFrom !== null && /\d{1,2}\s*(?:gio|h|g)/.test(normalizeAssistantText(text)) ? parsed.hourFrom : null,
    partySize: strictCount ?? null };
}

type Counts = { tp: number; fp: number; fn: number };
function metrics(counts: Counts) {
  const precision = counts.tp + counts.fp ? counts.tp / (counts.tp + counts.fp) : 0;
  const recall = counts.tp + counts.fn ? counts.tp / (counts.tp + counts.fn) : 0;
  return { precision, recall, f1: precision + recall ? 2 * precision * recall / (precision + recall) : 0, ...counts };
}
function categoricalCounts(rows: EvaluationRow[], predictions: Prediction[], field: 'intent' | 'movieTitle' | 'budget' | 'seatZone' | 'timeWindow' | 'day' | 'specificDate' | 'hourFrom' | 'partySize'): Counts {
  return rows.reduce((sum, row, index) => {
    const gold = field === 'seatZone' ? canonical(row[field]) : row[field] ?? null;
    const predicted = field === 'seatZone' ? canonical(predictions[index][field]) : predictions[index][field] ?? null;
    if (gold === predicted) { if (gold !== null) sum.tp += 1; }
    else { if (predicted !== null) sum.fp += 1; if (gold !== null) sum.fn += 1; }
    return sum;
  }, { tp: 0, fp: 0, fn: 0 });
}
function genreCounts(rows: EvaluationRow[], predictions: Prediction[]): Counts {
  return rows.reduce((sum, row, index) => {
    const gold = setGenres(row); const predicted = setGenres(predictions[index]);
    for (const value of predicted) predicted.has(value) && gold.has(value) ? sum.tp += 1 : sum.fp += 1;
    for (const value of gold) if (!predicted.has(value)) sum.fn += 1;
    return sum;
  }, { tp: 0, fp: 0, fn: 0 });
}
function percentile(values: number[], fraction: number) {
  return values.length ? [...values].sort((a, b) => a - b)[Math.min(values.length - 1, Math.ceil(values.length * fraction) - 1)] : 0;
}

function readRows(): { rows: EvaluationRow[]; path: string; requestedHuman: boolean } {
  const configured = process.env.ASSISTANT_EVAL_DATASET;
  const path = configured ? resolve(configured) : resolve('tests/assistant-eval-synthetic.jsonl');
  const raw = readFileSync(path, 'utf8').split(/\r?\n/).filter(line => line.trim());
  const rows = raw.map((line, index) => {
    try { return JSON.parse(line) as EvaluationRow; }
    catch { throw new Error(`Invalid JSONL at ${path}:${index + 1}`); }
  });
  return { rows, path, requestedHuman: Boolean(configured) };
}

describe('on-device assistant evaluation harness', () => {
  it('validates held-out data and reports rule/model/hybrid metrics without claiming synthetic data as human', () => {
    const { rows, path, requestedHuman } = readRows();
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.every(row => row.split === 'test')).toBe(true);
    expect(rows.every(row => requestedHuman ? row.source === 'human' : row.source === 'synthetic')).toBe(true);
    if (requestedHuman) expect(rows.every(row => row.schemaVersion === 1 && Boolean(row.utteranceId) && Boolean(row.groupId))).toBe(true);
    const normalizedTexts = rows.map(row => normalizeModelText(row.text));
    expect(new Set(normalizedTexts).size).toBe(rows.length);
    const prototypeTexts = new Set(assistantModelTrainingExamples.map(row => normalizeModelText(row.text)));
    expect(normalizedTexts.some(text => prototypeTexts.has(text))).toBe(false);

    const predictors = { rules: rulePrediction, model: modelPrediction, combined: combinedPrediction };
    const report: Record<string, unknown> = {};
    for (const [name, predict] of Object.entries(predictors)) {
      const elapsed: number[] = [];
      const predictions = rows.map(row => {
        const started = performance.now(); const result = predict(row.text); elapsed.push(performance.now() - started); return result;
      });
      const fields = ['intent', 'movieTitle', 'genre', 'budget', 'seatZone', 'timeWindow', 'day', 'specificDate', 'hourFrom', 'partySize'] as const;
      const counts: Record<string, ReturnType<typeof metrics>> = {};
      const overallCounts: Counts = { tp: 0, fp: 0, fn: 0 };
      for (const field of fields) counts[field] = metrics(field === 'genre' ? genreCounts(rows, predictions) : categoricalCounts(rows, predictions, field));
      for (const field of fields) {
        const fieldCounts = field === 'genre' ? genreCounts(rows, predictions) : categoricalCounts(rows, predictions, field);
        overallCounts.tp += fieldCounts.tp; overallCounts.fp += fieldCounts.fp; overallCounts.fn += fieldCounts.fn;
      }
      const intentClasses = [...new Set(rows.map(row => row.intent))];
      const intentByClass = Object.fromEntries(intentClasses.map(intent => {
        const classRows = rows.map((row, index) => ({ row, prediction: predictions[index] }));
        const result = metrics(classRows.reduce((sum, item) => {
          const gold = item.row.intent === intent; const predicted = item.prediction.intent === intent;
          if (gold && predicted) sum.tp += 1; else { if (predicted) sum.fp += 1; if (gold) sum.fn += 1; }
          return sum;
        }, { tp: 0, fp: 0, fn: 0 }));
        return [intent, result];
      }));
      const intentConfusion: Record<string, Record<string, number>> = Object.fromEntries(intentClasses.map(actual => [actual,
        Object.fromEntries([...new Set([...intentClasses, 'unknown' as AssistantIntent])].map(predicted => [predicted, 0]))]));
      rows.forEach((row, index) => { intentConfusion[row.intent][predictions[index].intent] += 1; });
      const clarificationRows = predictions.filter(item => item.intent === 'unknown' || item.confidence < 0.24).length;
      const intentMacro = Object.values(intentByClass).reduce((sum, value) => ({ precision: sum.precision + value.precision / intentClasses.length,
        recall: sum.recall + value.recall / intentClasses.length, f1: sum.f1 + value.f1 / intentClasses.length }), { precision: 0, recall: 0, f1: 0 });
      report[name] = { sampleCount: rows.length, source: rows[0].source, overallMicro: metrics(overallCounts), metrics: counts, intentByClass, intentConfusion,
        intentMacro, clarificationRate: clarificationRows / rows.length,
        hostLatencyMs: { average: elapsed.reduce((sum, value) => sum + value, 0) / elapsed.length, p95: percentile(elapsed, 0.95) } };
    }
    const humanTestCount = rows.filter(row => row.source === 'human' && row.split === 'test').length;
    const modelBytes = statSync(resolve('apps/mobile/src/presentation/screeningLanguageModel.ts')).size;
    const artifactPath = resolve('apps/mobile/src/presentation/assistant-intent-model.json');
    const artifactBytes = statSync(artifactPath).size;
    const artifactStatus = JSON.parse(readFileSync(artifactPath, 'utf8')).status;
    console.log(JSON.stringify({ dataset: path, source: rows[0].source, noPrototypeTextOverlap: true,
      humanHeldOut: { count: rows[0].source === 'human' ? humanTestCount : 0, required: 150, status: rows[0].source === 'human' && humanTestCount >= 150 ? 'ready' : 'incomplete' },
      model: { status: artifactStatus, artifactBytes, runtimeSourceBytes: modelBytes },
      note: 'Host timings and TypeScript source size are not phone latency or compiled model weights.', results: report }, null, 2));
  });
});
