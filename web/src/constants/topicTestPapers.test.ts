import { TOPIC_TEST_QUESTION_COUNTS } from './assessment';
import { TOPIC_TEST_EXPLANATIONS } from './topicTestExplanations';
import {
  findTopicTest,
  findTopicTestForWeek,
  TOPIC_TEST_BANK,
} from './topicTestPapers';
import { TOPIC_TEST_WEEK_100_ROWS } from './topicTestsWeek100';
import { TOPIC_TEST_WEEK_101_ROWS } from './topicTestsWeek101';

// Every topic test has at least this many questions
const MIN_QUESTIONS = 50;

// Class 9 tests start with paper week 100 on their own bank, so their
// written weekly papers start with week 101
const FIRST_WRITTEN_WEEK = (topicId: string) =>
  topicId.endsWith('_class_9') ? 101 : 100;

describe('topic test papers', () => {
  const papers = Object.entries(TOPIC_TEST_BANK).map(
    ([topicId, questions]) => ({
      topicId,
      questions,
    }),
  );

  it('has a paper for each featured topic and each Class 8, 9 and 10 chapter', () => {
    // 7 featured tests; Class 8 Mathematics 16, Class 8 Science 18,
    // Class 9 Mathematics 8, Class 9 Science 13, Class 10 Science 16
    expect(papers).toHaveLength(7 + 16 + 18 + 8 + 13 + 16);
    papers.forEach(paper =>
      expect(paper.topicId).toMatch(/^topic_[a-z0-9_]+_class_(8|9|10|11|12)$/),
    );
    expect(
      papers.filter(paper =>
        /^topic_mathematics_[a-z_]+_class_8$/.test(paper.topicId),
      ),
    ).toHaveLength(16);
    expect(
      papers.filter(paper =>
        /^topic_(chemistry|biology|physics)_[a-z_]+_class_8$/.test(
          paper.topicId,
        ),
      ),
    ).toHaveLength(18);
    expect(
      papers.filter(paper =>
        /^topic_mathematics_[a-z_]+_class_9$/.test(paper.topicId),
      ),
    ).toHaveLength(8);
    expect(
      papers.filter(paper =>
        /^topic_(chemistry|biology|physics)_[a-z_]+_class_9$/.test(
          paper.topicId,
        ),
      ),
    ).toHaveLength(13);
    expect(
      papers.filter(paper =>
        /^topic_(chemistry|biology|physics)_[a-z_]+_class_10$/.test(
          paper.topicId,
        ),
      ),
    ).toHaveLength(16);
  });

  it.each(papers)(
    '$topicId has at least 50 distinct questions, each with four distinct options',
    ({ questions }) => {
      expect(questions.length).toBeGreaterThanOrEqual(MIN_QUESTIONS);
      expect(new Set(questions.map(question => question.prompt)).size).toBe(
        questions.length,
      );
      questions.forEach(question => {
        const labels = question.options.map(option => option.label.trim());
        expect(new Set(labels).size).toBe(4);
        labels.forEach(label => expect(label).not.toBe(''));
        expect(
          question.options.filter(option => option.key === question.answer),
        ).toHaveLength(1);
        expect(question.prompt).toMatch(/[?.:!…)\]”’"]$|_{3,}/);
      });
      // The right answer is not always in the same place
      expect(
        new Set(questions.map(question => question.answer)).size,
      ).toBeGreaterThan(2);
    },
  );

  // The topic list reads the counts without downloading the questions
  it('lists exactly the topics that have a paper, with their sizes', () => {
    expect(TOPIC_TEST_QUESTION_COUNTS).toEqual(
      Object.fromEntries(
        papers.map(paper => [paper.topicId, paper.questions.length]),
      ),
    );
  });

  it.each(papers)(
    '$topicId explains every answer',
    ({ topicId, questions }) => {
      expect(TOPIC_TEST_EXPLANATIONS[topicId]).toHaveLength(questions.length);
      questions.forEach(question =>
        expect(question.explanation?.trim()).toBeTruthy(),
      );
    },
  );

  it('has no paper for topics not written yet', () => {
    expect(findTopicTest('topic_biology_ecosystem_class_12')).toBeNull();
    expect(findTopicTest('constructor')).toBeNull();
  });
});

describe.each([
  [100, TOPIC_TEST_WEEK_100_ROWS],
  [101, TOPIC_TEST_WEEK_101_ROWS],
])('the papers written for paper week %i', (week, rows) => {
  const ids = Object.keys(rows);

  it('has a new paper for every topic test', () => {
    expect([...ids].sort()).toEqual(
      Object.keys(TOPIC_TEST_BANK)
        .filter(topicId => FIRST_WRITTEN_WEEK(topicId) <= week)
        .sort(),
    );
  });

  it.each(ids)(
    '%s: 50 new questions, each with one right answer and a reason',
    topicId => {
      const paper = findTopicTestForWeek(topicId, week)!;
      expect(paper).toHaveLength(50);
      // Nothing from the test's own bank or from any earlier week
      const earlier = new Set(
        [
          findTopicTest(topicId)!,
          ...[100, 101]
            .filter(
              earlierWeek =>
                FIRST_WRITTEN_WEEK(topicId) <= earlierWeek &&
                earlierWeek < week,
            )
            .map(earlierWeek => findTopicTestForWeek(topicId, earlierWeek)!),
        ].flatMap(questions => questions.map(question => question.prompt)),
      );
      paper.forEach(question => {
        expect(earlier.has(question.prompt)).toBe(false);
        expect(question.options.map(option => option.key)).toContain(
          question.answer,
        );
        expect(question.explanation).toBeTruthy();
      });
      expect(new Set(paper.map(question => question.prompt)).size).toBe(50);
    },
  );

  it('has no paper for a week nothing was written for', () => {
    expect(findTopicTestForWeek(ids[0], 99)).toBeNull();
  });
});
