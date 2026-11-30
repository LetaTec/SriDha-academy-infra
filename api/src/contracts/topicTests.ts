// The shape of GET /api/topic-tests. See catalogue.ts for what this folder
// is. Types only: nothing here runs.

import type { Price } from './catalogue.js';

// A topic test: 20 questions on one topic, bought one 45-minute attempt at
// a time. Tests stand apart from the classes in the catalogue.
export type TopicTest = {
  id: string;
  // The subject's slug, as on the catalogue's subjects, e.g. "mathematics"
  subject: string;
  // The name on test cards, e.g. "Ray optics"
  title: string;
  // e.g. "Class 12"
  level: string;
  // A name from the website's icon set; null means the subject's icon
  icon: string | null;
  // What the test covers, shown on its checkout
  covers: string[];
  // What one attempt costs
  price: Price;
};

export type TopicTestsResponse = { tests: TopicTest[] };
