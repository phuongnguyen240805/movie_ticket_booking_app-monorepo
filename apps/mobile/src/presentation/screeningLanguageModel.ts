import intentModelJson from './assistant-intent-model.json';

/**
 * Expo Go compatible on-device intent inference. A versioned human-trained
 * linear artifact is preferred; the repository currently ships an untrained
 * placeholder and therefore uses the synthetic prototype plus deterministic rules.
 */
export type AssistantIntent = 'find_screening' | 'recommend_movie' | 'find_seats' | 'unknown';
export type TimeWindow = 'morning' | 'afternoon' | 'evening' | 'late' | null;

const examples: Record<AssistantIntent, string[]> = {
  find_screening: [
    'tim suat chieu phu hop', 'cho toi xem lich chieu', 'phim nao co suat toi nay',
    'dat lich xem phim ngay mai', 'muon di xem phim cuoi tuan', 'goi y mot suat chieu',
  ],
  recommend_movie: [
    'goi y phim hay', 'toi nen xem phim gi', 'tim phim de xem cung ban',
    'phim nao dang xem', 'muon tim mot bo phim', 'goi y phim theo the loai',
  ],
  find_seats: [
    'tim ghe ngoi can nhau', 'chon cho toi ghe giua', 'can hai ghe hang sau',
    'ghe nao con trong', 'tim nhom ghe phia truoc', 'muon ngoi gan man hinh',
  ],
  unknown: ['xin chao', 'cam on ban', 'toi can ho tro', 'khong biet nua'],
};
export const assistantModelTrainingExamples: ReadonlyArray<{ intent: AssistantIntent; text: string }> = Object.entries(examples)
  .flatMap(([intent, phrases]) => phrases.map(text => ({ intent: intent as AssistantIntent, text })));

export interface LanguageModelResult {
  intent: AssistantIntent;
  confidence: number;
  inferenceMode: 'trained-model' | 'prototype' | 'rules';
  genres: string[];
  excludedGenres: string[];
  seatZone: 'front' | 'middle' | 'back' | 'any';
  timeWindow: TimeWindow;
}

export interface IntentArtifact {
  schemaVersion: number; status: string; trainingSource: string | null; classes: AssistantIntent[];
  ngrams: string[]; idf: number[]; coefficients: number[][]; intercepts: number[];
  confidenceThreshold: number; normalizationVersion: string; ngramRange: [number, number];
}
const artifact = intentModelJson as unknown as IntentArtifact;
const artifactFeatureIndex = new Map(artifact.ngrams.map((gram, index) => [gram, index]));

export function inferIntentFromArtifact(text: string, model: IntentArtifact, featureIndex = new Map(model.ngrams.map((gram, index) => [gram, index]))): { intent: AssistantIntent; confidence: number } | null {
  if (model.schemaVersion !== 1 || model.status !== 'trained' || model.trainingSource !== 'human' || model.normalizationVersion !== 'nfd-strip-marks-v1' ||
      model.ngramRange?.[0] !== 2 || model.ngramRange?.[1] !== 5 ||
      !Array.isArray(model.classes) || !Array.isArray(model.ngrams) || !Array.isArray(model.idf) || !Array.isArray(model.coefficients) || !Array.isArray(model.intercepts) ||
      model.classes.length !== 4 || new Set(model.classes).size !== 4 || model.classes.some(label => !['find_screening', 'recommend_movie', 'find_seats', 'unknown'].includes(label)) ||
      model.ngrams.length === 0 || new Set(model.ngrams).size !== model.ngrams.length || model.ngrams.length !== model.idf.length || model.idf.some(value => !Number.isFinite(value) || value <= 0) ||
      model.coefficients.length !== model.classes.length || model.coefficients.some(row => row.length !== model.ngrams.length) ||
      model.coefficients.some(row => row.some(value => !Number.isFinite(value))) || model.intercepts.length !== model.classes.length || model.intercepts.some(value => !Number.isFinite(value)) ||
      !Number.isFinite(model.confidenceThreshold) || model.confidenceThreshold < 0 || model.confidenceThreshold > 1) return null;
  const normalized = normalizeModelText(text);
  const counts = new Map<string, number>();
  for (let size = 2; size <= 5; size += 1) {
    for (let index = 0; index <= normalized.length - size; index += 1) {
      const gram = normalized.slice(index, index + size);
      counts.set(gram, (counts.get(gram) || 0) + 1);
    }
  }
  const vector: Array<[number, number]> = [];
  let normSquared = 0;
  for (const [gram, count] of counts) {
    const feature = featureIndex.get(gram);
    if (feature === undefined) continue;
    const value = (1 + Math.log(count)) * model.idf[feature];
    vector.push([feature, value]); normSquared += value * value;
  }
  if (!vector.length || normSquared === 0) return null;
  const length = Math.sqrt(normSquared);
  const logits = model.classes.map((_, classIndex) => {
    let score = model.intercepts[classIndex];
    for (const [feature, value] of vector) score += model.coefficients[classIndex][feature] * value / length;
    return score;
  });
  const maxLogit = Math.max(...logits);
  const exponentials = logits.map(value => Math.exp(value - maxLogit));
  const denominator = exponentials.reduce((sum, value) => sum + value, 0);
  const probabilities = exponentials.map(value => value / denominator);
  const bestIndex = probabilities.indexOf(Math.max(...probabilities));
  const confidence = probabilities[bestIndex];
  return { intent: confidence < model.confidenceThreshold ? 'unknown' : model.classes[bestIndex], confidence };
}

function classifyWithTrainedModel(text: string) { return inferIntentFromArtifact(text, artifact, artifactFeatureIndex); }

export function normalizeModelText(value: string): string {
  return value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/g, 'd').toLowerCase();
}

function grams(text: string): Set<string> {
  const padded = `  ${normalizeModelText(text).replace(/[^a-z0-9 ]/g, ' ')}  `.replace(/\s+/g, ' ');
  const result = new Set<string>();
  for (let size = 2; size <= 4; size += 1) {
    for (let index = 0; index <= padded.length - size; index += 1) result.add(padded.slice(index, index + size));
  }
  return result;
}

function similarity(left: Set<string>, right: Set<string>): number {
  let intersection = 0;
  for (const gram of left) if (right.has(gram)) intersection += 1;
  const union = left.size + right.size - intersection;
  return union ? intersection / union : 0;
}

function editDistance(left: string, right: string): number {
  const row = Array.from({ length: right.length + 1 }, (_, index) => index);
  for (let i = 1; i <= left.length; i += 1) {
    let diagonal = row[0];
    row[0] = i;
    for (let j = 1; j <= right.length; j += 1) {
      const previous = row[j];
      row[j] = Math.min(row[j] + 1, row[j - 1] + 1, diagonal + (left[i - 1] === right[j - 1] ? 0 : 1));
      diagonal = previous;
    }
  }
  return row[right.length];
}

function isNearTypo(token: string, word: string): boolean {
  if (token.length < 6 || Math.abs(token.length - word.length) > 1) return false;
  if (editDistance(token, word) <= 1) return true;
  if (token.length !== word.length) return false;
  for (let index = 0; index < token.length - 1; index += 1) {
    if (token[index] !== word[index] && token[index] === word[index + 1] && token[index + 1] === word[index]) {
      return token.slice(0, index) === word.slice(0, index) && token.slice(index + 2) === word.slice(index + 2);
    }
  }
  return false;
}

export function isGenreToken(value: string): boolean {
  const token = normalizeModelText(value);
  return Object.values(genreAliases).flat().some(alias => alias.split(' ').some(word =>
    word === token || isNearTypo(token, word),
  ));
}

const intentVectors = Object.entries(examples).map(([intent, phrases]) => ({
  intent: intent as AssistantIntent,
  vectors: phrases.map(grams),
}));

function classifyIntent(text: string): { intent: AssistantIntent; confidence: number } {
  const input = grams(text);
  const ranked = intentVectors.map(({ intent, vectors }) => ({
    intent,
    score: Math.max(...vectors.map(vector => similarity(input, vector))),
  })).sort((a, b) => b.score - a.score);
  const top = ranked[0];
  const runnerUp = ranked[1];
  // Margin-based confidence is conservative because the prototype corpus is small.
  const confidence = Math.max(0, Math.min(1, (top.score - (runnerUp?.score ?? 0)) / 0.22));
  return { intent: confidence >= 0.24 ? top.intent : 'unknown', confidence };
}

function classifyIntentByRules(query: string): { intent: AssistantIntent; confidence: number } {
  if (/(?:hom nay|toi nay|ngay mai|toi mai|cuoi tuan|thu bay|chu nhat|\d{1,2}\s*(?:gio|h|g)|suat chieu|lich chieu)/.test(query)) return { intent: 'find_screening', confidence: 0.8 };
  if (/(?:goi y|gioi thieu|nen xem phim gi|muon xem phim|phim de xem|xem cung ban|phim [a-z ]+ nao hay)/.test(query)) return { intent: 'recommend_movie', confidence: 0.8 };
  if (/(?:ghe|cho ngoi|cho nao|ngoi can nhau|hang dau|hang giua|hang sau)/.test(query)) return { intent: 'find_seats', confidence: 0.8 };
  return { intent: 'unknown', confidence: 0.2 };
}

const genreAliases: Record<string, string[]> = {
  action: ['hanh dong', 'action', 'vo thuat'], comedy: ['phim hai', 'hai huoc', 'comedy', 'vui nhon'],
  romance: ['lang man', 'tinh cam', 'romance'], horror: ['kinh di', 'ma', 'horror'],
  animation: ['hoat hinh', 'animation', 'hoat hinh gia dinh'], family: ['gia dinh', 'tre em', 'family'],
  thriller: ['giat gan', 'gay can', 'thriller'], drama: ['tam ly', 'chinh kich', 'drama'],
  adventure: ['phieu luu', 'adventure'], documentary: ['tai lieu', 'documentary'],
};

function findGenres(text: string): { genres: string[]; excludedGenres: string[] } {
  const query = normalizeModelText(text).replace(/[^a-z0-9]+/g, ' ').trim();
  const tokens = query.split(/[^a-z0-9]+/).filter(Boolean);
  const genres: string[] = [];
  const excludedGenres: string[] = [];
  for (const [genre, aliases] of Object.entries(genreAliases)) {
    let index = -1;
    let matchedText = '';
    for (const alias of aliases) {
      index = ` ${query} `.indexOf(` ${alias} `);
      if (index >= 0) { index = Math.max(0, index - 1); matchedText = alias; break; }
      const typoToken = tokens.find(token => alias.split(' ').some(word => isNearTypo(token, word)));
      if (typoToken) { index = query.indexOf(typoToken); matchedText = typoToken; break; }
    }
    if (index < 0) continue;
    const preceding = query.slice(Math.max(0, index - 36), index).trim().split(/\s+/).slice(-4).join(' ');
    const suffix = query.slice(index + matchedText.length).trim().split(/\s+/).slice(0, 4).join(' ');
    const negated = /(?:^|\s)(?:khong|tru|ngoai tru|excluding|not)(?:\s+\w+){0,3}\s*$/.test(preceding)
      || /^(?:khong phai gu|khong hop gu|khong thich|khong muon|not for me|not my taste)(?:\s|$)/.test(suffix);
    (negated ? excludedGenres : genres).push(genre);
  }
  return { genres, excludedGenres };
}

export function inferAssistantLanguage(text: string): LanguageModelResult {
  const query = normalizeModelText(text);
  const trainedClassification = classifyWithTrainedModel(query);
  const artifactNeedsRuleFallback = artifact.status === 'trained' && !trainedClassification;
  const classification = trainedClassification || (artifactNeedsRuleFallback ? classifyIntentByRules(query) : classifyIntent(query));
  const hasScheduleSignal = /(?:hom nay|toi nay|ngay mai|toi mai|cuoi tuan|thu bay|chu nhat|\d{1,2}\s*(?:gio|h|g)|suat chieu|lich chieu)/.test(query);
  const hasRecommendationSignal = /(?:goi y|gioi thieu|nen xem phim gi|muon xem phim|phim de xem|xem cung ban|phim [a-z ]+ nao hay)/.test(query);
  const hasSeatSignal = /(?:ghe|cho ngoi|cho nao|ngoi can nhau|hang dau|hang giua|hang sau)/.test(query);
  const hasRuleIntent = hasScheduleSignal || hasRecommendationSignal || hasSeatSignal;
  const intent = hasScheduleSignal ? 'find_screening' : hasRecommendationSignal ? 'recommend_movie' : hasSeatSignal ? 'find_seats' : classification.intent;
  const confidence = hasScheduleSignal || hasRecommendationSignal ? Math.max(0.5, classification.confidence) : classification.confidence;
  const genreSlots = findGenres(query);
  const seatZone = /(?:hang sau|phia sau|cuoi rap|xa man hinh)/.test(query) ? 'back'
    : /(?:hang dau|phia truoc|gan man hinh)/.test(query) ? 'front'
      : /(?:ghe giua|hang giua|trung tam)/.test(query) ? 'middle' : 'any';
  const clockSuffix = query.match(/\b\d{1,2}(?::\d{2})?\s*(?:gio|h|g)\s*(sang|chieu|toi)\b/);
  const timeWindow: TimeWindow = /(?:sang som|buoi sang)/.test(query) || clockSuffix?.[1] === 'sang' ? 'morning'
    : /(?:buoi chieu|chieu nay)/.test(query) || clockSuffix?.[1] === 'chieu' ? 'afternoon'
        : /(?:toi nay|buoi toi|toi mai)/.test(query) || clockSuffix?.[1] === 'toi' ? 'evening'
        : /(?:dem muon|khuya)/.test(query) ? 'late' : null;
  return { intent, confidence, inferenceMode: trainedClassification ? 'trained-model' : artifactNeedsRuleFallback || hasRuleIntent ? 'rules' : 'prototype', ...genreSlots, seatZone, timeWindow };
}
