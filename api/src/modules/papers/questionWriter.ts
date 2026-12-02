import Anthropic from '@anthropic-ai/sdk';
import { zodOutputFormat } from '@anthropic-ai/sdk/helpers/zod';
import { z } from 'zod';

import type { WeeklyPaper } from './paperList.js';

// A question as the writer drafts it: four options, one right
export type DraftQuestion = {
  prompt: string;
  options: string[];
  answerIndex: number;
  explanation: string;
};

// Writes new questions for a paper, and answers questions without being
// told the key (the check every question must pass before it is used)
export type QuestionWriter = {
  write: (
    paper: WeeklyPaper,
    count: number,
    avoid: readonly string[],
  ) => Promise<DraftQuestion[]>;
  // The index of the option it judges right, per question (null when it
  // cannot tell)
  answer: (
    paper: WeeklyPaper,
    questions: readonly Pick<DraftQuestion, 'prompt' | 'options'>[],
  ) => Promise<(number | null)[]>;
};

// Claude Haiku 5.5: the low-cost model, a dollar or two a week for every
// paper. Each question is still checked by answering it again without the
// key, and only questions that agree are used.
const MODEL = 'claude-haiku-5-5';
// Room for the model's thinking as well as the questions
const MAX_TOKENS = 64_000;

const DraftsSchema = z.object({
  questions: z.array(
    z.object({
      prompt: z.string(),
      options: z.array(z.string()),
      answerIndex: z.number().int(),
      explanation: z.string(),
    }),
  ),
});

const AnswersSchema = z.object({
  answers: z.array(
    z.object({
      number: z.number().int(),
      answerIndex: z.number().int(),
    }),
  ),
});

const WRITING_RULES = `Each question is multiple choice with exactly four options and exactly one right answer.

Write for Indian students. Questions should be hard: they test understanding and working, not recall of a single word. Mix question types: reasoning about a situation, short calculations, reading a statement or data, and finding the true or false statement.

Every fact must be correct and match the syllabus given. Work every calculation through yourself and make sure exactly one option is right. Make the three wrong options believable, based on real mistakes students make. Options appear in a random order, so never write "all of the above", "none of the above", "both A and B" or anything else that refers to other options by position or letter.

Each question must make sense alone: no figures, diagrams, tables you have not written out, or references to "the passage" or "the figure". Plain text only: no Markdown, no LaTeX. Use Unicode for maths (x², √, π, ×, ÷, −, ≤, →). Use Indian context (₹, Indian names and places) where a setting is needed.

The explanation is one or two short sentences saying why the right answer is right.`;

const textOf = (message: Anthropic.Message) =>
  message.content
    .flatMap(block => (block.type === 'text' ? [block.text] : []))
    .join('');

export const createClaudeQuestionWriter = (apiKey: string): QuestionWriter => {
  const client = new Anthropic({ apiKey });

  const ask = async <Schema extends z.ZodType>(
    schema: Schema,
    prompt: string,
  ): Promise<z.infer<Schema>> => {
    const stream = client.messages.stream({
      model: MODEL,
      max_tokens: MAX_TOKENS,
      output_config: {
        effort: 'high',
        format: zodOutputFormat(schema),
      },
      messages: [{ role: 'user', content: prompt }],
    });
    const message = await stream.finalMessage();

    if (message.stop_reason !== 'end_turn') {
      throw new Error(`Question writer stopped: ${message.stop_reason}`);
    }

    return schema.parse(JSON.parse(textOf(message)));
  };

  return {
    write: async (paper, count, avoid) => {
      const avoidList =
        avoid.length === 0
          ? ''
          : `\n\nThis paper has already used the questions below. Do not repeat any of them, reword them, or ask the same thing with different numbers; ask about different ideas and situations.\n<used_questions>\n${avoid.map(prompt => `- ${prompt}`).join('\n')}\n</used_questions>`;

      const { questions } = await ask(
        DraftsSchema,
        `Write ${count} new questions for the SriDha Academy paper "${paper.title}".\n\nScope: ${paper.scope}\n\n${WRITING_RULES}${avoidList}`,
      );
      return questions;
    },

    answer: async (paper, questions) => {
      const listed = questions
        .map(
          (question, index) =>
            `Question ${index + 1}: ${question.prompt}\n${question.options
              .map((option, optionIndex) => `  ${optionIndex}. ${option}`)
              .join('\n')}`,
        )
        .join('\n\n');

      const { answers } = await ask(
        AnswersSchema,
        `These questions are for the paper "${paper.title}". Scope: ${paper.scope}\n\nWork out each one carefully and give the number of the right option (0 to 3). If a question has no right option, more than one right option, or is unclear, give -1.\n\n${listed}`,
      );

      const byNumber = new Map(
        answers.map(answer => [answer.number, answer.answerIndex]),
      );
      return questions.map((_, index) => {
        const answer = byNumber.get(index + 1);
        return answer !== undefined && answer >= 0 && answer <= 3
          ? answer
          : null;
      });
    },
  };
};
