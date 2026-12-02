// The shape of GET /api/papers/:paperKey/weeks/:week. See catalogue.ts for
// what this folder is. Types only: nothing here runs.

// One question of a week's paper. Options are in the order to show them.
export type PaperQuestion = {
  // Unique within the paper, e.g. "w101-7"
  id: string;
  prompt: string;
  options: string[];
  // Which option is right, counting from 0
  answerIndex: number;
  // Why the right answer is right, shown after the paper is marked
  explanation: string;
};

// A paper's questions for one paper week. Paper weeks start each
// Wednesday at 00:00 India time; week 0 began on 1 January 2025.
export type PaperWeekResponse = {
  // "topic:<topic test id>" or "sample:<class or exam>:<subject>"
  paperKey: string;
  week: number;
  questions: PaperQuestion[];
};
