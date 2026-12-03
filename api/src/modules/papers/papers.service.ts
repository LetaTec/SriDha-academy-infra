import type { AppContext } from '../../app/context.js';
import type { PaperQuestion } from '../../contracts/papers.js';
import { ApiError, ERROR_CODE } from '../../http/errors.js';
import { findPublicPaper } from './paperList.js';
import { paperWeekOf } from './paperWeek.js';
import { findWeekQuestions } from './papers.repository.js';

// A free paper's questions for a week that has begun. A week still to come
// is never shown, even when it is already written. A topic test paper is
// answered exactly like an unknown paper, so the route reveals nothing
// about it.
export const getWeekPaper = async (
  { db, now }: Pick<AppContext, 'db' | 'now'>,
  paperKey: string,
  week: number,
): Promise<PaperQuestion[]> => {
  if (!findPublicPaper(paperKey)) {
    throw new ApiError(404, ERROR_CODE.paperNotFound, 'There is no such paper');
  }

  const questions =
    week > paperWeekOf(now())
      ? []
      : await findWeekQuestions(db, paperKey, week);

  if (questions.length === 0) {
    throw new ApiError(
      404,
      ERROR_CODE.paperWeekNotReady,
      "This week's paper is not ready",
    );
  }

  return questions.map(question => ({
    id: `w${week}-${question.position}`,
    prompt: question.prompt,
    options: question.options,
    answerIndex: question.answerIndex,
    explanation: question.explanation,
  }));
};
