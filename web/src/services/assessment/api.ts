import type { PaperWeekResponse } from '@contracts/papers';
import type { SampleTestQuestion } from '@constants/assessment';
import { API_CLIENT } from '@services/http/api';

import { toPaperQuestions } from './mappers';

// A paper waits this long for the API (which may be waking up) before the
// website's own question bank is used instead
const PAPER_TIMEOUT_MS = 10_000;

// A paper's questions for a paper week that has begun. Fails with
// PAPER_WEEK_NOT_READY when that week's questions were not written in time.
export const getWeekPaper = async (
  paperKey: string,
  week: number,
): Promise<SampleTestQuestion[]> =>
  toPaperQuestions(
    (
      await API_CLIENT.get<PaperWeekResponse>(
        `/papers/${encodeURIComponent(paperKey)}/weeks/${week}`,
        { timeout: PAPER_TIMEOUT_MS },
      )
    ).data.questions,
  );
