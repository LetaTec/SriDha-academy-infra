import { FREE_PAPERS } from '../../db/freePapers.js';
import { RETIRED_TOPIC_IDS } from '../../db/retiredTopics.js';
import { TOPIC_TESTS } from '../../db/topicTests.js';

// Every paper that gets new questions each week: what it is called, how
// many questions it has, and what the question writer needs to know.
export type WeeklyPaper = {
  key: string;
  size: number;
  // e.g. "Class 8 Mathematics topic test: Rational numbers"
  title: string;
  // What its questions must stay within
  scope: string;
};

// What a topic test and a free paper show
export const TOPIC_TEST_QUESTIONS = 50;
export const FREE_PAPER_QUESTIONS = 20;

const SUBJECT_NAME: Record<string, string> = {
  accountancy: 'Accountancy',
  businessStudies: 'Business Studies',
  economics: 'Economics',
  physics: 'Physics',
  chemistry: 'Chemistry',
  mathematics: 'Mathematics',
  biology: 'Biology',
};

const ncertNote = (level: string) =>
  `the NCERT textbook and CBSE syllabus for ${level}`;

export const WEEKLY_PAPERS: readonly WeeklyPaper[] = [
  ...TOPIC_TESTS.filter(test => !RETIRED_TOPIC_IDS.has(test.id)).map(test => ({
    key: `topic:${test.id}`,
    size: TOPIC_TEST_QUESTIONS,
    title: `${test.level} ${SUBJECT_NAME[test.subject] ?? test.subject} topic test: ${test.title}`,
    scope: `Only the topic "${test.title}" as taught in ${ncertNote(test.level)}. It covers: ${test.covers.join('; ')}.`,
  })),
  ...FREE_PAPERS.map(paper => ({
    key: `sample:${paper.track}:${paper.subject}`,
    size: FREE_PAPER_QUESTIONS,
    title: `${paper.level} ${paper.subjectName} practice paper`,
    scope: `A spread of questions across ${paper.syllabus}.`,
  })),
];

const PAPERS_BY_KEY = new Map(WEEKLY_PAPERS.map(paper => [paper.key, paper]));

export const findWeeklyPaper = (key: string) => PAPERS_BY_KEY.get(key) ?? null;

// Free papers are public. Topic test papers are paid for, so their
// questions, answers and explanations are never served by the public
// papers route (H1, DECISION.md DEC-044).
export const FREE_PAPER_KEY_PREFIX = 'sample:';

export const findPublicPaper = (key: string) =>
  key.startsWith(FREE_PAPER_KEY_PREFIX) ? findWeeklyPaper(key) : null;
