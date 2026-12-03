import { Router } from 'express';
import { z } from 'zod';

import type { AppContext } from '../../app/context.js';
import type { PaperWeekResponse } from '../../contracts/papers.js';
import { validate } from '../../http/validate.js';
import { getWeekPaper } from './papers.service.js';

const weekParams = z.strictObject({
  paperKey: z.string().trim().min(1).max(200),
  week: z.coerce.number().int().min(0).max(100_000),
});

// Public: a free paper's questions for a week that has begun (weeks start
// each Wednesday, India time). Topic test papers are paid for and are
// never served here: any topic: key is 404 PAPER_NOT_FOUND. Attempts are
// bought and timed through /api/test-attempts.
export const createPapersRouter = (context: AppContext) => {
  const router = Router();

  router.get('/:paperKey/weeks/:week', async (req, res) => {
    const { paperKey, week } = validate(weekParams, { ...req.params }, 'query');
    res.json({
      paperKey,
      week,
      questions: await getWeekPaper(context, paperKey, week),
    } satisfies PaperWeekResponse);
  });

  return router;
};
