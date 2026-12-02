import type { SampleTestQuestion } from '@constants/assessment';

import { paperForWeek, paperWeekOf, paperWeekStart } from './paperWeek';

const pool = (size: number): SampleTestQuestion[] =>
  Array.from({ length: size }, (_, index) => ({
    id: `p-${index + 1}`,
    prompt: `Question ${index + 1}`,
    options: [
      { key: 'a', label: `right ${index + 1}` },
      { key: 'b', label: `wrong ${index + 1}a` },
      { key: 'c', label: `wrong ${index + 1}b` },
      { key: 'd', label: `wrong ${index + 1}c` },
    ],
    answer: 'a',
  }));

const rightLabel = (question: SampleTestQuestion) =>
  question.options.find(option => option.key === question.answer)?.label;

describe('paper weeks', () => {
  it('starts a new week at midnight on Wednesday, India time', () => {
    // Wednesday 3 December 2025, 00:00 IST is Tuesday 18:30 UTC
    const wednesday = Date.UTC(2025, 11, 2, 18, 30);
    expect(paperWeekOf(wednesday)).toBe(paperWeekOf(wednesday - 1) + 1);
    expect(paperWeekStart(paperWeekOf(wednesday))).toBe(wednesday);
    // A whole week later, the next one begins
    const nextWednesday = wednesday + 7 * 24 * 60 * 60 * 1000;
    expect(paperWeekOf(nextWednesday - 1)).toBe(paperWeekOf(wednesday));
    expect(paperWeekOf(nextWednesday)).toBe(paperWeekOf(wednesday) + 1);
    expect(new Date(paperWeekStart(0)).getUTCDay()).toBe(2);
  });
});

describe('paperForWeek', () => {
  it('gives every student the same paper for the same week', () => {
    expect(paperForWeek(pool(100), 'topic_x', 50, 3)).toEqual(
      paperForWeek(pool(100), 'topic_x', 50, 3),
    );
  });

  it('picks the paper size, with no question twice', () => {
    const paper = paperForWeek(pool(100), 'topic_x', 50, 7);
    expect(paper).toHaveLength(50);
    expect(new Set(paper.map(question => question.id)).size).toBe(50);
  });

  it('keeps each right answer right after shuffling the options', () => {
    paperForWeek(pool(100), 'topic_x', 50, 11).forEach(question => {
      expect(rightLabel(question)).toBe(`right ${question.id.slice(2)}`);
      expect(question.options.map(option => option.key)).toEqual([
        'a',
        'b',
        'c',
        'd',
      ]);
    });
  });

  it('uses every question of the pool before repeating any', () => {
    const seen = [0, 1].flatMap(week =>
      paperForWeek(pool(100), 'topic_x', 50, week).map(question => question.id),
    );
    expect(new Set(seen).size).toBe(100);
  });

  it('changes the questions from one week to the next when the pool is bigger', () => {
    const ids = (week: number) =>
      new Set(
        paperForWeek(pool(100), 'topic_x', 50, week).map(
          question => question.id,
        ),
      );
    const thisWeek = ids(4);
    const nextWeek = ids(5);
    expect([...nextWeek].some(id => !thisWeek.has(id))).toBe(true);
  });

  it('uses a pool no bigger than the paper whole, in a new order each week', () => {
    const order = (week: number) =>
      paperForWeek(pool(20), 'sample', 20, week).map(question => question.id);
    expect(new Set(order(1))).toEqual(new Set(order(2)));
    expect(order(1)).not.toEqual(order(2));
  });
});
