import assert from 'node:assert/strict';
import { after, before, beforeEach, describe, it } from 'node:test';

import { findPublicPaper, WEEKLY_PAPERS } from '../modules/papers/paperList.js';
import { paperWeekOf, paperWeekStart } from '../modules/papers/paperWeek.js';
import type {
  DraftQuestion,
  QuestionWriter,
} from '../modules/papers/questionWriter.js';
import { startTestServer } from '../test/testServer.js';
import { promptKeyOf, runPaperGeneration, writeWeekPaper } from './papers.js';

const FREE_PAPER = WEEKLY_PAPERS.find(
  paper => paper.key === 'sample:class8:mathematics',
)!;
const TOPIC_PAPER = WEEKLY_PAPERS.find(paper =>
  paper.key.startsWith('topic:'),
)!;

// A writer that numbers its questions, so every one is new, unless told to
// write some it wrote before
const fakeWriter = ({
  repeatFirst = 0,
  wrongEvery = 0,
  malformedEvery = 0,
}: {
  repeatFirst?: number;
  wrongEvery?: number;
  malformedEvery?: number;
} = {}) => {
  let next = 1;
  const calls = { write: 0, answer: 0, avoided: [] as string[][] };
  const question = (number: number): DraftQuestion => ({
    prompt: `What is ${number} + ${number}?`,
    options: [
      `${2 * number}`,
      `${2 * number + 1}`,
      `${2 * number + 2}`,
      `${2 * number + 3}`,
    ],
    answerIndex: 0,
    explanation: `${number} + ${number} = ${2 * number}`,
  });
  const writer: QuestionWriter = {
    write: async (_paper, count, avoid) => {
      calls.write += 1;
      calls.avoided.push([...avoid]);
      const repeats = Array.from(
        { length: Math.min(repeatFirst, count) },
        (_, index) => question(index + 1),
      );
      repeatFirst = 0;
      const fresh = Array.from({ length: count - repeats.length }, () => {
        const number = next;
        next += 1;
        const draft = question(1000 + number);
        return malformedEvery && number % malformedEvery === 0
          ? { ...draft, options: ['A', 'a', 'b', 'c'] }
          : draft;
      });
      return [...repeats, ...fresh];
    },
    answer: async (_paper, questions) => {
      calls.answer += 1;
      return questions.map((_, index) =>
        wrongEvery && (index + 1) % wrongEvery === 0 ? 1 : 0,
      );
    },
  };
  return { writer, calls };
};

const rightOption = (row: { options: string[]; answer_index: number }) =>
  row.options[row.answer_index];

describe('weekly papers', () => {
  let server: Awaited<ReturnType<typeof startTestServer>>;
  const week = () => paperWeekOf(server.clock.now());

  before(async () => {
    server = await startTestServer();
  });

  after(async () => {
    await server.close();
  });

  beforeEach(async () => {
    await server.db.query('DELETE FROM paper_questions');
  });

  it('counts paper weeks from Wednesday midnight in India', () => {
    // Wednesday 2 December 2026, 00:00 IST
    const wednesday = new Date(Date.UTC(2026, 11, 1, 18, 30));
    assert.equal(
      paperWeekOf(wednesday),
      paperWeekOf(new Date(wednesday.getTime() - 1)) + 1,
    );
    assert.deepEqual(paperWeekStart(paperWeekOf(wednesday)), wednesday);
  });

  it('writes a whole paper whose answers survive the shuffled options', async () => {
    const { writer } = fakeWriter();
    assert.equal(
      await writeWeekPaper({ db: server.db, writer }, TOPIC_PAPER, 5),
      true,
    );
    const rows = await server.db.all<{
      prompt: string;
      options: string[];
      answer_index: number;
    }>(
      'SELECT prompt, options, answer_index FROM paper_questions WHERE paper_key = $1 AND week = 5 ORDER BY position',
      [TOPIC_PAPER.key],
    );
    assert.equal(rows.length, 50);
    for (const row of rows) {
      const number = Number(/What is (\d+)/.exec(row.prompt)?.[1]);
      assert.equal(rightOption(row), String(2 * number));
    }
  });

  it('never uses a question twice on the same paper', async () => {
    const first = fakeWriter();
    await writeWeekPaper(
      { db: server.db, writer: first.writer },
      FREE_PAPER,
      1,
    );

    // The writer offers last week's first ten questions again
    const second = fakeWriter({ repeatFirst: 10 });
    const original = second.writer.write;
    let offset = false;
    second.writer.write = async (paper, count, avoid) => {
      const drafts = await original(paper, count, avoid);
      if (offset) return drafts;
      offset = true;
      // Last week's wording, in another case and spacing
      return drafts.map((draft, index) =>
        index < 10
          ? {
              ...draft,
              prompt: `  WHAT is ${1000 + index + 1}  + ${1000 + index + 1} ?`,
            }
          : { ...draft, prompt: draft.prompt.replace('What', 'Find') },
      );
    };
    assert.equal(
      await writeWeekPaper(
        { db: server.db, writer: second.writer },
        FREE_PAPER,
        2,
      ),
      true,
    );

    const keys = await server.db.all<{ prompt_key: string }>(
      'SELECT prompt_key FROM paper_questions WHERE paper_key = $1',
      [FREE_PAPER.key],
    );
    assert.equal(keys.length, 40);
    assert.equal(new Set(keys.map(row => row.prompt_key)).size, 40);
    // The writer was shown last week's questions to steer away from
    assert.ok(second.calls.avoided[0].includes('What is 1001 + 1001?'));
  });

  it('treats the same words in another case or spacing as the same question', () => {
    assert.equal(
      promptKeyOf('What is 2 + 2?'),
      promptKeyOf('  what IS 2+2 ? '),
    );
    assert.notEqual(
      promptKeyOf('What is 2 + 2?'),
      promptKeyOf('What is 2 + 3?'),
    );
  });

  it('drops questions whose check disagrees or that are malformed, and asks for more', async () => {
    const { writer, calls } = fakeWriter({ wrongEvery: 4, malformedEvery: 7 });
    assert.equal(
      await writeWeekPaper({ db: server.db, writer }, FREE_PAPER, 3),
      true,
    );
    assert.ok(calls.write >= 2);
    const rows = await server.db.all<{ options: string[] }>(
      'SELECT options FROM paper_questions WHERE paper_key = $1 AND week = 3',
      [FREE_PAPER.key],
    );
    assert.equal(rows.length, 20);
    assert.ok(rows.every(row => !row.options.includes('A')));
  });

  it('saves nothing when it cannot fill the paper', async () => {
    const { writer } = fakeWriter({ wrongEvery: 1 });
    assert.equal(
      await writeWeekPaper({ db: server.db, writer }, FREE_PAPER, 4),
      false,
    );
    const { rowCount } = await server.db.query(
      'SELECT 1 FROM paper_questions WHERE paper_key = $1',
      [FREE_PAPER.key],
    );
    assert.equal(rowCount, 0);
  });

  it('writes this week and next week, once per paper', async () => {
    const { writer } = fakeWriter();
    const papers = [FREE_PAPER, TOPIC_PAPER];
    const run = await runPaperGeneration({
      db: server.db,
      writer,
      now: () => server.clock.now(),
      papers,
    });
    assert.deepEqual(run, { week: week(), written: 4, failed: 0 });
    for (const paper of papers) {
      const weeks = await server.db.all<{ week: number }>(
        'SELECT DISTINCT week FROM paper_questions WHERE paper_key = $1 ORDER BY week',
        [paper.key],
      );
      assert.deepEqual(
        weeks.map(row => Number(row.week)),
        [week(), week() + 1],
      );
    }
    // No question is on both weeks
    const { rowCount } = await server.db.query(
      'SELECT prompt_key FROM paper_questions GROUP BY paper_key, prompt_key HAVING count(*) > 1',
    );
    assert.equal(rowCount, 0);

    const again = await runPaperGeneration({
      db: server.db,
      writer,
      now: () => server.clock.now(),
      papers,
    });
    assert.deepEqual(again, { week: week(), written: 0, failed: 0 });
  });

  it('shows a week that has begun, never one still to come', async () => {
    const { writer } = fakeWriter();
    const current = week();
    await writeWeekPaper({ db: server.db, writer }, FREE_PAPER, current);
    await writeWeekPaper({ db: server.db, writer }, FREE_PAPER, current + 1);
    const client = server.createClient();
    const path = (paperWeek: number) =>
      `/api/papers/${encodeURIComponent(FREE_PAPER.key)}/weeks/${paperWeek}`;

    const shown = await client.request('GET', path(current));
    assert.equal(shown.status, 200);
    assert.equal(shown.body.paperKey, FREE_PAPER.key);
    assert.equal(shown.body.questions.length, 20);
    assert.equal(shown.body.questions[0].id, `w${current}-1`);
    assert.equal(shown.body.questions[0].options.length, 4);

    const ahead = await client.request('GET', path(current + 1));
    assert.equal(ahead.status, 404);
    assert.equal(ahead.body.code, 'PAPER_WEEK_NOT_READY');

    const missing = await client.request('GET', path(current - 1));
    assert.equal(missing.body.code, 'PAPER_WEEK_NOT_READY');

    const unknown = await client.request(
      'GET',
      `/api/papers/${encodeURIComponent('topic:nope')}/weeks/${current}`,
    );
    assert.equal(unknown.status, 404);
    assert.equal(unknown.body.code, 'PAPER_NOT_FOUND');

    const badWeek = await client.request('GET', `${path(0).slice(0, -1)}soon`);
    assert.equal(badWeek.status, 400);
  });

  it('never serves a paid topic test paper publicly, though the job still writes it', async () => {
    const { writer } = fakeWriter();
    const current = week();
    await writeWeekPaper({ db: server.db, writer }, TOPIC_PAPER, current);
    await writeWeekPaper({ db: server.db, writer }, FREE_PAPER, current);
    // The weekly job is unaffected: the topic paper is written and stored
    const stored = await server.db.all<{ prompt: string }>(
      'SELECT prompt FROM paper_questions WHERE paper_key = $1 AND week = $2',
      [TOPIC_PAPER.key, current],
    );
    assert.equal(stored.length, TOPIC_PAPER.size);

    const client = server.createClient();
    const topicPath = (key: string) =>
      `/api/papers/${encodeURIComponent(key)}/weeks/${current}`;
    for (const key of [
      TOPIC_PAPER.key,
      ` ${TOPIC_PAPER.key} `,
      TOPIC_PAPER.key.toUpperCase(),
      `sample:${TOPIC_PAPER.key}`,
    ]) {
      const response = await client.request('GET', topicPath(key));
      assert.equal(response.status, 404, key);
      // Answered exactly like a paper that does not exist
      assert.equal(response.body.code, 'PAPER_NOT_FOUND', key);
      const body = JSON.stringify(response.body);
      assert.ok(!body.includes('answerIndex'), key);
      assert.ok(!body.includes('explanation'), key);
      assert.ok(
        stored.every(question => !body.includes(question.prompt)),
        key,
      );
    }
    // Every week of it, including ones already over
    for (const paperWeek of [0, current - 1, current + 1]) {
      const response = await client.request(
        'GET',
        `/api/papers/${encodeURIComponent(TOPIC_PAPER.key)}/weeks/${paperWeek}`,
      );
      assert.equal(response.status, 404);
      assert.equal(response.body.code, 'PAPER_NOT_FOUND');
    }

    // The free paper of the same week is still served in full
    const free = await client.request(
      'GET',
      `/api/papers/${encodeURIComponent(FREE_PAPER.key)}/weeks/${current}`,
    );
    assert.equal(free.status, 200);
    assert.equal(free.body.questions.length, FREE_PAPER.size);
    assert.equal(typeof free.body.questions[0].answerIndex, 'number');
  });

  it('serves every free paper key and no topic test key', () => {
    for (const paper of WEEKLY_PAPERS) {
      const isFree = paper.key.startsWith('sample:');
      assert.equal(findPublicPaper(paper.key) !== null, isFree, paper.key);
    }
    assert.ok(WEEKLY_PAPERS.some(paper => paper.key.startsWith('topic:')));
  });

  it('lists a paper for every topic test and every free paper', () => {
    const keys = WEEKLY_PAPERS.map(paper => paper.key);
    assert.equal(new Set(keys).size, keys.length);
    assert.ok(keys.includes('sample:class9:mathematics'));
    assert.ok(keys.includes('sample:class10:science'));
    assert.ok(keys.includes('sample:ca:maths'));
    assert.equal(keys.filter(key => key.startsWith('sample:')).length, 32);
  });
});
