import { createHash, randomInt } from 'node:crypto';

import type { Database } from '../db/client.js';
import { logger } from '../logging/logger.js';
import {
  WEEKLY_PAPERS,
  type WeeklyPaper,
} from '../modules/papers/paperList.js';
import { paperWeekOf } from '../modules/papers/paperWeek.js';
import {
  findPapersWithWeek,
  findRecentPrompts,
  findUsedPromptKeys,
  insertWeekQuestions,
  type NewPaperQuestion,
} from '../modules/papers/papers.repository.js';
import type {
  DraftQuestion,
  QuestionWriter,
} from '../modules/papers/questionWriter.js';

const HOUR_MS = 60 * 60 * 1000;
// The first run waits a few minutes, so it never slows a cold start
const FIRST_RUN_DELAY_MS = 5 * 60 * 1000;
// Questions asked for in one request
const DRAFTS_PER_REQUEST = 25;
// The writer sees this many of the paper's earlier questions to steer away
// from (repeats are refused by the database whatever it writes)
const RECENT_PROMPTS_SHOWN = 300;
const PROMPT_SHOWN_LENGTH = 200;
const MAX_PROMPT_LENGTH = 600;
const MAX_OPTION_LENGTH = 200;
const MAX_EXPLANATION_LENGTH = 600;

// Options are shown in a random order, so none may point at the others
const REFERS_TO_OTHER_OPTIONS =
  /\b(all|none|both|neither) of (the )?(above|these|them)\b|\bboth [a-d] and [a-d]\b|\boption [a-d]\b|\(([a-d])\) and \(([a-d])\)/i;
// Questions must stand alone, as text
const NEEDS_A_PICTURE =
  /\b(the|this|given) (figure|diagram|graph|image|picture|passage)\b|\$|\\\(|\\frac|\*\*/i;

// One key per question wording: the same words, whatever the case, spacing
// or punctuation, are the same question
export const promptKeyOf = (prompt: string) =>
  createHash('sha256')
    .update(
      prompt
        .normalize('NFKC')
        .toLowerCase()
        .replace(/[^\p{L}\p{N}]+/gu, ' ')
        .trim(),
    )
    .digest('hex');

const isWellFormed = (question: DraftQuestion) => {
  const prompt = question.prompt.trim();
  const options = question.options.map(option => option.trim());
  const explanation = question.explanation.trim();
  return (
    prompt.length > 0 &&
    prompt.length <= MAX_PROMPT_LENGTH &&
    explanation.length > 0 &&
    explanation.length <= MAX_EXPLANATION_LENGTH &&
    options.length === 4 &&
    options.every(
      option => option.length > 0 && option.length <= MAX_OPTION_LENGTH,
    ) &&
    new Set(options.map(option => option.toLowerCase())).size === 4 &&
    Number.isInteger(question.answerIndex) &&
    question.answerIndex >= 0 &&
    question.answerIndex <= 3 &&
    ![prompt, ...options].some(
      text => REFERS_TO_OTHER_OPTIONS.test(text) || NEEDS_A_PICTURE.test(text),
    )
  );
};

const tidy = (question: DraftQuestion): DraftQuestion => ({
  prompt: question.prompt.trim(),
  options: question.options.map(option => option.trim()),
  answerIndex: question.answerIndex,
  explanation: question.explanation.trim(),
});

// The options in a random order, so the right answer is not always in the
// same place
const withOptionsShuffled = (question: DraftQuestion): DraftQuestion => {
  const order = [0, 1, 2, 3];
  for (let i = order.length - 1; i > 0; i -= 1) {
    const j = randomInt(i + 1);
    [order[i], order[j]] = [order[j], order[i]];
  }
  return {
    ...question,
    options: order.map(index => question.options[index]),
    answerIndex: order.indexOf(question.answerIndex),
  };
};

type PaperJobContext = {
  db: Database;
  writer: QuestionWriter;
};

// Writes one paper's questions for a week and saves them, or saves nothing.
// A question is kept only when it is well formed, new to this paper (in
// any week), and the writer, answering it again without the key, picks the
// same answer.
export const writeWeekPaper = async (
  { db, writer }: PaperJobContext,
  paper: WeeklyPaper,
  week: number,
) => {
  const used = await findUsedPromptKeys(db, paper.key);
  const recent = (
    await findRecentPrompts(db, paper.key, RECENT_PROMPTS_SHOWN)
  ).map(prompt => prompt.slice(0, PROMPT_SHOWN_LENGTH));
  const kept: DraftQuestion[] = [];
  const maxRequests = Math.ceil(paper.size / DRAFTS_PER_REQUEST) + 3;
  let requests = 0;
  let drafted = 0;

  while (kept.length < paper.size && requests < maxRequests) {
    requests += 1;
    const wanted = Math.min(DRAFTS_PER_REQUEST, paper.size - kept.length + 5);
    const drafts = await writer.write(paper, wanted, [
      ...kept.map(question => question.prompt),
      ...recent,
    ]);
    drafted += drafts.length;

    const fresh: DraftQuestion[] = [];
    for (const draft of drafts.map(tidy).filter(isWellFormed)) {
      const key = promptKeyOf(draft.prompt);
      if (!used.has(key)) {
        used.add(key);
        fresh.push(draft);
      }
    }
    if (fresh.length === 0) continue;

    const answers = await writer.answer(paper, fresh);
    fresh.forEach((question, index) => {
      if (answers[index] === question.answerIndex && kept.length < paper.size) {
        kept.push(question);
      }
    });
  }

  if (kept.length < paper.size) {
    logger.error('papers.week_incomplete', {
      paperKey: paper.key,
      week,
      kept: kept.length,
      needed: paper.size,
      drafted,
    });
    return false;
  }

  const questions: NewPaperQuestion[] = kept
    .map(withOptionsShuffled)
    .map((question, index) => ({
      ...question,
      position: index + 1,
      promptKey: promptKeyOf(question.prompt),
    }));
  await insertWeekQuestions(db, paper.key, week, questions);
  logger.info('papers.week_written', {
    paperKey: paper.key,
    week,
    drafted,
    kept: questions.length,
  });
  return true;
};

// Papers written at the same time (each paper's requests stay in order)
const PAPERS_AT_ONCE = 4;

// Writes this week's and next week's paper for every paper that has none
// yet: this week's first, so a paper missing on Wednesday (the website is
// showing its own bank meanwhile) gets new questions the same day. A
// paper already open in a browser keeps the questions it opened with.
export const runPaperGeneration = async ({
  db,
  writer,
  now,
  papers = WEEKLY_PAPERS,
}: PaperJobContext & {
  now: () => Date;
  papers?: readonly WeeklyPaper[];
}) => {
  const current = paperWeekOf(now());
  const weeks = [current, current + 1];
  const done = await Promise.all(
    weeks.map(week => findPapersWithWeek(db, week)),
  );
  // One job per paper, its weeks in order: a paper's two weeks are never
  // written at the same time, so they cannot pick the same question
  const jobs = papers
    .map(paper => ({
      paper,
      weeks: weeks.filter((_, index) => !done[index].has(paper.key)),
    }))
    .filter(job => job.weeks.length > 0);
  let written = 0;
  let failed = 0;

  const work = async () => {
    for (let job = jobs.shift(); job; job = jobs.shift()) {
      for (const week of job.weeks) {
        const { paper } = job;
        // A week that has ended is not written
        if (week < paperWeekOf(now())) continue;
        try {
          if (await writeWeekPaper({ db, writer }, paper, week)) {
            written += 1;
          } else {
            failed += 1;
          }
        } catch (error) {
          failed += 1;
          logger.error('papers.week_failed', {
            paperKey: paper.key,
            week,
            error,
          });
        }
      }
    }
  };
  await Promise.all(Array.from({ length: PAPERS_AT_ONCE }, work));

  logger.info('jobs.papers_finished', { week: current, written, failed });
  return { week: current, written, failed };
};

// Checks every hour for papers still missing this or next week's questions. One run
// at a time: a run can take hours.
export const startPaperJobs = (options: {
  db: Database;
  writer: QuestionWriter | null;
  now: () => Date;
}) => {
  const { writer } = options;
  if (!writer) {
    logger.warn('papers.writer_not_configured', {
      effect:
        'no new weekly questions are written; papers use the website question banks',
    });
    return () => {};
  }

  let running = false;
  const run = () => {
    if (running) return;
    running = true;
    runPaperGeneration({ ...options, writer })
      .catch(error => {
        logger.error('jobs.papers_failed', { error });
      })
      .finally(() => {
        running = false;
      });
  };

  const firstRun = setTimeout(run, FIRST_RUN_DELAY_MS);
  const hourly = setInterval(run, HOUR_MS);
  firstRun.unref();
  hourly.unref();

  return () => {
    clearTimeout(firstRun);
    clearInterval(hourly);
  };
};
