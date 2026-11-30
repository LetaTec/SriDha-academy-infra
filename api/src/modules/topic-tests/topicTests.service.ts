import type { TopicTest } from '../../contracts/topicTests.js';
import { RETIRED_TOPIC_IDS } from '../../db/retiredTopics.js';
import type { LibrarySubject } from '../../db/topicLibrary.js';
import { TOPIC_TEST_PRICE_PAISE, TOPIC_TESTS } from '../../db/topicTests.js';

// Each subject's slug, as the catalogue's subjects have it (catalogueSeed.ts)
const SUBJECT_SLUG: Record<LibrarySubject, string> = {
  accountancy: 'accounts',
  businessStudies: 'business-studies',
  economics: 'economics',
  physics: 'physics',
  chemistry: 'chemistry',
  mathematics: 'mathematics',
  biology: 'biology',
};

// Every test on offer, in the list's order. Tests come from code, not the
// database, so a new test is live once deployed.
export const listTopicTests = (): TopicTest[] =>
  TOPIC_TESTS.filter(test => !RETIRED_TOPIC_IDS.has(test.id)).map(test => ({
    id: test.id,
    subject: SUBJECT_SLUG[test.subject],
    title: test.title,
    level: test.level,
    icon: test.icon ?? null,
    covers: [...test.covers],
    price: {
      amountPaise: TOPIC_TEST_PRICE_PAISE,
      currency: 'INR',
      taxLabel: null,
    },
  }));
