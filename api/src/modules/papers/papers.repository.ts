import type { Database, DatabaseClient, Row } from '../../db/client.js';

export type StoredPaperQuestion = {
  position: number;
  prompt: string;
  options: string[];
  answerIndex: number;
  explanation: string;
};

export type NewPaperQuestion = StoredPaperQuestion & { promptKey: string };

const toQuestion = (row: Row): StoredPaperQuestion => ({
  position: Number(row.position),
  prompt: String(row.prompt),
  options: (row.options as unknown[]).map(String),
  answerIndex: Number(row.answer_index),
  explanation: String(row.explanation),
});

// A week's questions for a paper, in order; empty when it has none
export const findWeekQuestions = async (
  db: DatabaseClient,
  paperKey: string,
  week: number,
) =>
  (
    await db.all<Row>(
      `SELECT position, prompt, options, answer_index, explanation
       FROM paper_questions
       WHERE paper_key = $1 AND week = $2
       ORDER BY position`,
      [paperKey, week],
    )
  ).map(toQuestion);

// The papers that already have a given week's questions
export const findPapersWithWeek = async (db: DatabaseClient, week: number) =>
  new Set(
    (
      await db.all<Row>(
        'SELECT DISTINCT paper_key FROM paper_questions WHERE week = $1',
        [week],
      )
    ).map(row => String(row.paper_key)),
  );

// Every question key a paper has used, in any week
export const findUsedPromptKeys = async (
  db: DatabaseClient,
  paperKey: string,
) =>
  new Set(
    (
      await db.all<Row>(
        'SELECT prompt_key FROM paper_questions WHERE paper_key = $1',
        [paperKey],
      )
    ).map(row => String(row.prompt_key)),
  );

// A paper's most recent questions, newest first, so the writer can steer
// away from them
export const findRecentPrompts = async (
  db: DatabaseClient,
  paperKey: string,
  limit: number,
) =>
  (
    await db.all<Row>(
      `SELECT prompt FROM paper_questions
       WHERE paper_key = $1
       ORDER BY week DESC, position
       LIMIT $2`,
      [paperKey, limit],
    )
  ).map(row => String(row.prompt));

// Saves a week's paper whole. The unique keys refuse a question the paper
// has used before, or a week that is already saved, and then nothing is
// saved.
export const insertWeekQuestions = (
  db: Database,
  paperKey: string,
  week: number,
  questions: readonly NewPaperQuestion[],
) =>
  db.transaction(async tx => {
    for (const question of questions) {
      await tx.run(
        `INSERT INTO paper_questions
           (paper_key, week, position, prompt, options, answer_index,
            explanation, prompt_key)
         VALUES ($1, $2, $3, $4, $5::jsonb, $6, $7, $8)`,
        [
          paperKey,
          week,
          question.position,
          question.prompt,
          JSON.stringify(question.options),
          question.answerIndex,
          question.explanation,
          question.promptKey,
        ],
      );
    }
  });
