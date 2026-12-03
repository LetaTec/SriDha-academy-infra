// The free papers: a 20-question, 20-minute paper for each class or exam
// and subject, on the homepage and the sample test page. The website lists
// the same classes and subjects (SAMPLE_TEST_TRACKS in
// web/src/constants/assessment.ts) and keys each paper
// "sample:<class or exam>:<subject>".

export type FreePaperEntry = {
  track: string;
  subject: string;
  // Who the paper is for and what it covers, for the question writer
  level: string;
  subjectName: string;
  syllabus: string;
};

const NCERT = (classNumber: number) =>
  `the NCERT textbooks and CBSE syllabus for Class ${classNumber}`;

const classPapers = (track: string, classNumber: number): FreePaperEntry[] =>
  (
    [
      ['accountancy', 'Accountancy'],
      ['businessStudies', 'Business Studies'],
      ['economics', 'Economics'],
      ['physics', 'Physics'],
      ['chemistry', 'Chemistry'],
      ['mathematics', 'Mathematics'],
      ['biology', 'Biology'],
    ] as const
  ).map(([subject, subjectName]) => ({
    track,
    subject,
    level: `Class ${classNumber}`,
    subjectName,
    syllabus: `the whole ${subjectName} syllabus of ${NCERT(classNumber)}`,
  }));

export const FREE_PAPERS: readonly FreePaperEntry[] = [
  {
    track: 'class8',
    subject: 'mathematics',
    level: 'Class 8',
    subjectName: 'Mathematics',
    syllabus: `the whole Mathematics syllabus of ${NCERT(8)} (Ganita Prakash)`,
  },
  {
    track: 'class8',
    subject: 'science',
    level: 'Class 8',
    subjectName: 'Science',
    syllabus: `the whole Science syllabus of ${NCERT(8)} (Curiosity)`,
  },
  {
    track: 'class9',
    subject: 'mathematics',
    level: 'Class 9',
    subjectName: 'Mathematics',
    syllabus: `the whole Mathematics syllabus of ${NCERT(9)} (Ganita Manjari Part I: coordinates, linear polynomials, numbers, algebraic identities, circles, perimeter and area, probability, sequences and progressions)`,
  },
  {
    track: 'class9',
    subject: 'science',
    level: 'Class 9',
    subjectName: 'Science',
    syllabus: `the whole Science syllabus of ${NCERT(9)} (Exploration: cells, tissues, motion, mixtures, force and laws of motion, work and energy, the atom, atoms and molecules, sound, reproduction, diversity and classification, the Earth as a system)`,
  },
  {
    track: 'class10',
    subject: 'science',
    level: 'Class 10',
    subjectName: 'Science',
    syllabus: `the whole Science syllabus of ${NCERT(10)}`,
  },
  ...classPapers('class11', 11),
  ...classPapers('class12', 12),
  ...(
    [
      ['physics', 'Physics'],
      ['chemistry', 'Chemistry'],
      ['mathematics', 'Mathematics'],
    ] as const
  ).map(([subject, subjectName]) => ({
    track: 'jee',
    subject,
    level: 'JEE Main',
    subjectName,
    syllabus: `the JEE Main ${subjectName} syllabus (Classes 11 and 12)`,
  })),
  ...(
    [
      ['physics', 'Physics'],
      ['chemistry', 'Chemistry'],
      ['biology', 'Biology'],
    ] as const
  ).map(([subject, subjectName]) => ({
    track: 'neet',
    subject,
    level: 'NEET (UG)',
    subjectName,
    syllabus: `the NEET (UG) ${subjectName} syllabus (NCERT Classes 11 and 12)`,
  })),
  ...(
    [
      ['logical', 'Logical reasoning'],
      ['quantitative', 'Quantitative aptitude'],
      ['verbal', 'Verbal ability'],
    ] as const
  ).map(([subject, subjectName]) => ({
    track: 'reasoning',
    subject,
    level: 'Competitive exam aptitude',
    subjectName,
    syllabus: `${subjectName.toLowerCase()} as tested in Indian competitive and aptitude exams`,
  })),
  ...(
    [
      ['accounting', 'Accounting'],
      ['law', 'Business law'],
      ['economics', 'Business economics'],
      ['maths', 'Business maths & statistics'],
    ] as const
  ).map(([subject, subjectName]) => ({
    track: 'ca',
    subject,
    level: 'CA Foundation',
    subjectName,
    syllabus: `the ICAI CA Foundation ${subjectName} syllabus`,
  })),
];
