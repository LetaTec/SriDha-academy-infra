import { Router } from 'express';

import type { TopicTestsResponse } from '../../contracts/topicTests.js';
import { listTopicTests } from './topicTests.service.js';

// Public: anyone may see which topic tests there are and what an attempt
// costs. Buying an attempt is checkout (kind TEST_ATTEMPT); taking it is
// /api/test-attempts.
export const createTopicTestsRouter = () => {
  const router = Router();

  router.get('/', (_req, res) => {
    res.json({ tests: listTopicTests() } satisfies TopicTestsResponse);
  });

  return router;
};
