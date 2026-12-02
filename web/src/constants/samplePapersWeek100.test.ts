import { SAMPLE_TEST_TRACKS } from './assessment';
import { findSamplePaper, findSamplePaperForWeek } from './sampleTestPapers';

describe('the free papers written for paper week 100', () => {
  const papers = SAMPLE_TEST_TRACKS.flatMap(track =>
    track.subjects.map(subject => [track.key, subject.key] as const),
  );

  it.each(papers)(
    '%s %s: 20 new questions, each with one right answer and a reason',
    (trackKey, subjectKey) => {
      const paper = findSamplePaperForWeek(trackKey, subjectKey, 100)!;
      expect(paper).toHaveLength(20);
      const earlier = new Set(
        findSamplePaper(trackKey, subjectKey)!.map(question => question.prompt),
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
