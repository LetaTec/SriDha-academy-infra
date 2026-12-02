import type { SampleTestQuestion } from '@constants/assessment';

// Every paper changes each Wednesday at midnight, India time. A paper's
// questions for a week are picked from its pool (its bank of questions),
// and the questions and their options are put in a new order. The pick
// and the order are worked out from the paper and the week alone, so
// every student sees the same paper all week, on any device.

const WEEK_MS = 7 * 24 * 60 * 60 * 1000;
// Wednesday 1 January 2025, 00:00 in India (UTC+5:30)
const FIRST_WEDNESDAY_MS = Date.UTC(2024, 11, 31, 18, 30);

// The paper week a moment falls in, counted from the first Wednesday
export const paperWeekOf = (atMs: number) =>
  Math.floor((atMs - FIRST_WEDNESDAY_MS) / WEEK_MS);

// When the paper week containing a moment began
export const paperWeekStart = (week: number) =>
  FIRST_WEDNESDAY_MS + week * WEEK_MS;

// A small, repeatable random number generator (mulberry32)
const randomFrom = (seed: number) => {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
};

// A number from text (FNV-1a), to seed the generator
const hash = (text: string) => {
  let value = 2166136261;
  for (const char of text) {
    value ^= char.codePointAt(0) ?? 0;
    value = Math.imul(value, 16777619);
  }
  return value >>> 0;
};

const shuffled = <Item>(items: readonly Item[], seed: string): Item[] => {
  const random = randomFrom(hash(seed));
  const out = [...items];
  for (let i = out.length - 1; i > 0; i -= 1) {
    const j = Math.floor(random() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
};

const OPTION_KEYS = ['a', 'b', 'c', 'd'] as const;

// The options in a new order for the week. The right answer moves with its
// label, so it is still the right answer.
const withShuffledOptions = (
  question: SampleTestQuestion,
  seed: string,
): SampleTestQuestion => {
  const right = question.options.find(option => option.key === question.answer);
  const labels = shuffled(
    question.options.map(option => option.label),
    seed,
  );
  const options = labels.map((label, index) => ({
    key: OPTION_KEYS[index] ?? String(index),
    label,
  }));
  const answer =
    options.find(option => option.label === right?.label)?.key ??
    question.answer;
  return { ...question, options, answer };
};

// A paper for one week: `size` questions from the pool, taking the next
// block in a fixed order each week so every question is used before any
// repeats, then shuffled, with shuffled options. A pool no bigger than
// the paper is used whole, in a new order.
export const paperForWeek = (
  pool: readonly SampleTestQuestion[],
  paperId: string,
  size: number,
  week: number,
): SampleTestQuestion[] => {
  if (pool.length === 0) return [];
  const order = shuffled(pool, paperId);
  const count = Math.min(size, pool.length);
  const start = (((week * count) % pool.length) + pool.length) % pool.length;
  const picked = Array.from(
    { length: count },
    (_, index) => order[(start + index) % pool.length],
  );
  return shuffled(picked, `${paperId}:${week}`).map(question =>
    withShuffledOptions(question, `${paperId}:${week}:${question.id}`),
  );
};
