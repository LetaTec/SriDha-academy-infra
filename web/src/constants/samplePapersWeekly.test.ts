import { SAMPLE_TEST_TRACKS } from './assessment';
import { findSamplePaper, findSamplePaperForWeek } from './sampleTestPapers';

// Class 9 papers start with paper week 100 on their own bank, so their
// written weekly papers start with week 101
const FIRST_WRITTEN_WEEK = (trackKey: string) =>
  trackKey === 'class9' ? 101 : 100;

describe.each([100, 101])('the free papers written for paper week %i', week => {
  const papers = SAMPLE_TEST_TRACKS.filter(
    track => FIRST_WRITTEN_WEEK(track.key) <= week,
  ).flatMap(track =>
    track.subjects.map(subject => [track.key, subject.key] as const),
  );

  it.each(papers)(
    '%s %s: 20 new questions, each with one right answer and a reason',
    (trackKey, subjectKey) => {
      const paper = findSamplePaperForWeek(trackKey, subjectKey, week)!;
      expect(paper).toHaveLength(20);
      // Nothing from the subject's own bank or from any earlier week
      const earlier = new Set(
        [
          findSamplePaper(trackKey, subjectKey)!,
          ...[100, 101]
            .filter(
              earlierWeek =>
                FIRST_WRITTEN_WEEK(trackKey) <= earlierWeek &&
                earlierWeek < week,
            )
            .map(earlierWeek =>
              findSamplePaperForWeek(trackKey, subjectKey, earlierWeek)!,
            ),
        ].flatMap(questions => questions.map(question => question.prompt)),
      );
      paper.forEach(question => {
        expect(earlier.has(question.prompt)).toBe(false);
        expect(question.options.map(option => option.key)).toContain(
          question.answer,
        );
        expect(question.explanation).toBeTruthy();
      });
      expect(new Set(paper.map(question => question.prompt)).size).toBe(20);
    },
  );

  it('has no paper for a week nothing was written for', () => {
    expect(findSamplePaperForWeek('class11', 'physics', 99)).toBeNull();
  });
});
