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

describe('JEE Week 101 Physics additions', () => {
  it('ends with five reworded 2020 Chemistry question adaptations', () => {
    const paper = findSamplePaperForWeek('jee', 'physics', 101)!;
    const finalQuestions = paper.slice(-5);

    expect(finalQuestions.map(question => question.prompt)).toEqual([
      expect.stringContaining('bar magnet'),
      expect.stringContaining('roller'),
      expect.stringContaining('angular momentum'),
      expect.stringContaining('wavefront'),
      expect.stringContaining('kerosene'),
    ]);
    expect(
      finalQuestions.map(
        question =>
          question.options.find(option => option.key === question.answer)
            ?.label,
      ),
    ).toEqual([
      'In the same direction as the magnet',
      '75 cm',
      'πNQB₀R²',
      'The centre',
      '35/33',
    ]);
    expect(finalQuestions.map(question => question.explanation)).toEqual([
      expect.stringContaining('Eddy currents'),
      expect.stringContaining('75 cm'),
      expect.stringContaining('Angular impulse'),
      expect.stringContaining('wavefront'),
      expect.stringContaining('0.35 m'),
    ]);
  });
});

describe('JEE Week 101 Chemistry additions', () => {
  it('ends with the five 2020 Paper 1 questions and their correct answers', () => {
    const paper = findSamplePaperForWeek('jee', 'chemistry', 101)!;
    const finalQuestions = paper.slice(-5);

    expect(finalQuestions.map(question => question.prompt)).toEqual([
      expect.stringContaining('produces O₂'),
      expect.stringContaining('chloride precipitate'),
      expect.stringContaining('Newman projections'),
      expect.stringContaining('pi bonds'),
      expect.stringContaining('D-erythrose'),
    ]);
    expect(
      finalQuestions.map(
        question =>
          question.options.find(option => option.key === question.answer)
            ?.label,
      ),
    ).toEqual([
      'KO₂',
      'Ag⁺ and Pb²⁺',
      'Conformations of the same molecule',
      '5',
      '2',
    ]);
    expect(finalQuestions.map(question => question.explanation)).toEqual([
      expect.stringContaining('O₂'),
      expect.stringContaining('AgCl'),
      expect.stringContaining('molecular identity'),
      expect.stringContaining('1 + 2 + 2'),
      expect.stringContaining('enantiomer'),
    ]);
  });
});
