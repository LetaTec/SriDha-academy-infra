import { toPaperQuestions } from './mappers';

describe('papers from the API', () => {
  it('keys the options a to d and the answer by its key', () => {
    expect(
      toPaperQuestions([
        {
          id: 'w101-1',
          prompt: '2 + 2 =',
          options: ['3', '5', '4', '22'],
          answerIndex: 2,
          explanation: 'Two and two make four',
        },
      ]),
    ).toEqual([
      {
        id: 'w101-1',
        prompt: '2 + 2 =',
        options: [
          { key: 'a', label: '3' },
          { key: 'b', label: '5' },
          { key: 'c', label: '4' },
          { key: 'd', label: '22' },
        ],
        answer: 'c',
        explanation: 'Two and two make four',
      },
    ]);
  });
});
