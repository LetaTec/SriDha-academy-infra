import type { PaperQuestion } from '@contracts/papers';
import type { SampleTestQuestion } from '@constants/assessment';

const OPTION_KEYS = ['a', 'b', 'c', 'd'] as const;

// The API's questions in the shape the papers show: options keyed a to d,
// the answer by key
export const toPaperQuestions = (
  questions: readonly PaperQuestion[],
): SampleTestQuestion[] =>
  questions.map(question => {
    const options = question.options.map((label, index) => ({
      key: OPTION_KEYS[index] ?? String(index),
      label,
    }));
    return {
      id: question.id,
      prompt: question.prompt,
      options,
      answer: options[question.answerIndex]?.key ?? '',
      explanation: question.explanation,
    };
  });
