import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';

import {
  startTestServer,
  validRegistration,
  type TestClient,
} from '../../test/testServer.js';

const NOVEMBER_BATCH = 'batch_accountancy_rectification_of_errors_class_11_b1';
const DECEMBER_BATCH = 'batch_accountancy_rectification_of_errors_class_11_b2';

describe('catalogue and enrolments', () => {
  let server: Awaited<ReturnType<typeof startTestServer>>;
  let student: TestClient;
  let studentId: string;
  let otherStudent: TestClient;

  before(async () => {
    server = await startTestServer();
    student = server.createClient();
    const registered = await student.request(
      'POST',
      '/api/auth/register',
      validRegistration(),
    );
    studentId = registered.body.user.id;

    otherStudent = server.createClient();
    await otherStudent.request(
      'POST',
      '/api/auth/register',
      validRegistration({ email: 'ravi@example.com', fullName: 'Ravi Shah' }),
    );
  });

  after(async () => {
    await server.close();
  });

  it('serves the public catalogue as subject → chapter → topic → lesson → batch', async () => {
    const response = await server
      .createClient()
      .request('GET', '/api/catalogue');

    assert.equal(response.status, 200);
    const accounts = response.body.subjects.find(
      (subject: { slug: string }) => subject.slug === 'accounts',
    );
    const topic = accounts.chapters
      .flatMap((chapter: { topics: { id: string }[] }) => chapter.topics)
      .find(
        (item: { id: string }) =>
          item.id === 'topic_accountancy_rectification_of_errors_class_11',
      );
    assert.equal(topic.title, 'Learn Rectification of errors for Class 11');
    assert.equal(topic.lessons.length, 5);
    assert.equal(topic.lessons.at(-1).title, 'Q&A session');
    assert.deepEqual(topic.price, {
      amountPaise: 12900,
      currency: 'INR',
      taxLabel: null,
    });
    assert.equal(topic.batches[0].availability, 'OPEN');
    assert.equal(topic.batches[0].seatsRemaining, 300);
    // The roster's teacher
    assert.equal(topic.batches[0].instructorName, 'Richa Varyani');
  });

  // Seats are only taken through checkout; the amount comes from the
  // server and the seat belongs to the billing email
  const checkout = (
    client: TestClient,
    batchId: string,
    extra: Record<string, unknown> = {},
  ) =>
    client.request('POST', '/api/payments/checkout', {
      kind: 'ENROLMENT',
      batchId,
      fullName: 'Asha Verma',
      email: client === otherStudent ? 'ravi@example.com' : 'asha@example.com',
      mobile: '+91 98765 43210',
      state: 'Rajasthan',
      city: 'Jaipur',
      customerType: 'INDIVIDUAL',
      addressLine1: '12 Civil Lines',
      pinCode: '302006',
      ...extra,
    });

  it('no longer reserves seats without checkout', async () => {
    const response = await student.request('POST', '/api/enrolments', {
      batchId: NOVEMBER_BATCH,
    });

    assert.equal(response.status, 404);
  });

  it('enrols the student who owns the billing email as pending payment', async () => {
    const response = await checkout(student, NOVEMBER_BATCH);
    assert.equal(response.status, 201);

    const mine = await student.request('GET', '/api/enrolments');
    const [enrolment] = mine.body.enrolments;
    assert.equal(enrolment.status, 'PENDING_PAYMENT');
    assert.equal(enrolment.batch.id, NOVEMBER_BATCH);
    assert.equal(enrolment.batch.seatsRemaining, 299);
    assert.equal(enrolment.topic.lessons.length, 5);
    assert.equal(enrolment.topic.lessons.at(-1).title, 'Q&A session');

    const row = await server.db.get<{ user_id: string }>(
      'SELECT user_id FROM enrolments WHERE id = $1',
      [enrolment.id],
    );
    assert.equal(row?.user_id, studentId);
  });

  it('reuses the pending seat when the student checks out again', async () => {
    const response = await checkout(student, NOVEMBER_BATCH);
    assert.equal(response.status, 201);

    const count = await server.db.get<{ count: string | number }>(
      'SELECT COUNT(*) AS count FROM enrolments WHERE user_id = $1 AND batch_id = $2',
      [studentId, NOVEMBER_BATCH],
    );
    assert.equal(Number(count?.count), 1);
  });

  it('cannot enrol another user by supplying their id', async () => {
    const response = await checkout(otherStudent, DECEMBER_BATCH, {
      userId: studentId,
    });

    assert.equal(response.status, 400);
    assert.equal(response.body.code, 'REQUEST_VALIDATION_FAILED');

    const count = await server.db.get<{ count: string | number }>(
      'SELECT COUNT(*) AS count FROM enrolments WHERE user_id = $1 AND batch_id = $2',
      [studentId, DECEMBER_BATCH],
    );
    assert.equal(Number(count?.count), 0);
  });

  it('only lists the signed-in student’s own enrolments', async () => {
    const mine = await student.request('GET', '/api/enrolments');
    const theirs = await otherStudent.request('GET', '/api/enrolments');

    assert.equal(mine.body.enrolments.length, 1);
    assert.equal(theirs.body.enrolments.length, 0);
  });

  it('validates batch identifiers on the server', async () => {
    const response = await checkout(student, 'batch_does_not_exist');

    assert.equal(response.status, 404);
    assert.equal(response.body.code, 'BATCH_NOT_FOUND');
  });

  it('refuses inactive batches with their actual status', async () => {
    await server.db.query(
      "UPDATE batches SET status = 'INACTIVE' WHERE id = $1",
      [DECEMBER_BATCH],
    );

    try {
      const response = await checkout(otherStudent, DECEMBER_BATCH);
      assert.equal(response.status, 409);
      assert.equal(response.body.code, 'BATCH_UNAVAILABLE');
      assert.equal(response.body.details.availability, 'INACTIVE');
    } finally {
      await server.db.query(
        "UPDATE batches SET status = 'OPEN' WHERE id = $1",
        [DECEMBER_BATCH],
      );
    }
  });

  it('refuses full batches', async () => {
    await server.db.query('UPDATE batches SET capacity = 1 WHERE id = $1', [
      NOVEMBER_BATCH,
    ]);

    try {
      const response = await checkout(otherStudent, NOVEMBER_BATCH);
      assert.equal(response.status, 409);
      assert.equal(response.body.code, 'BATCH_FULL');

      const catalogue = await otherStudent.request('GET', '/api/catalogue');
      const batch = catalogue.body.subjects
        .flatMap(
          (subject: {
            chapters: { topics: { batches: { id: string }[] }[] }[];
          }) => subject.chapters,
        )
        .flatMap(
          (chapter: { topics: { batches: { id: string }[] }[] }) =>
            chapter.topics,
        )
        .flatMap((topic: { batches: { id: string }[] }) => topic.batches)
        .find((item: { id: string }) => item.id === NOVEMBER_BATCH);
      assert.equal(batch.availability, 'FULL');
      assert.equal(batch.seatsRemaining, 0);
    } finally {
      await server.db.query('UPDATE batches SET capacity = 300 WHERE id = $1', [
        NOVEMBER_BATCH,
      ]);
    }
  });

  it('closes registration at the batch start time in India', async () => {
    const original = await server.db.get<{
      start_date: string;
      start_time: string;
    }>('SELECT start_date, start_time FROM batches WHERE id = $1', [
      DECEMBER_BATCH,
    ]);
    const originalNow = server.clock.now;
    await server.db.query(
      "UPDATE batches SET start_date = '2026-10-10', start_time = '10:00' WHERE id = $1",
      [DECEMBER_BATCH],
    );

    const availabilityAt = async (moment: string) => {
      server.clock.now = () => new Date(moment);
      const response = await otherStudent.request('GET', '/api/catalogue');
      return response.body.subjects
        .flatMap((subject: { chapters: { topics: unknown[] }[] }) =>
          subject.chapters.flatMap(chapter => chapter.topics),
        )
        .flatMap((topic: { batches: { id: string }[] }) => topic.batches)
        .find((item: { id: string }) => item.id === DECEMBER_BATCH)
        .availability;
    };

    try {
      // 10:00 IST is 04:30 UTC: open a second before, closed from then on
      assert.equal(await availabilityAt('2026-10-10T04:29:59Z'), 'OPEN');
      assert.equal(await availabilityAt('2026-10-10T04:30:00Z'), 'CLOSED');

      const response = await checkout(otherStudent, DECEMBER_BATCH);
      assert.equal(response.status, 409);
      assert.equal(response.body.details.availability, 'CLOSED');
    } finally {
      server.clock.now = originalNow;
      await server.db.query(
        'UPDATE batches SET start_date = $2, start_time = $3 WHERE id = $1',
        [DECEMBER_BATCH, original?.start_date, original?.start_time],
      );
    }
  });

  it('closes batches whose start date has passed', async () => {
    await server.db.query(
      "UPDATE batches SET start_date = '2026-10-01' WHERE id = $1",
      [DECEMBER_BATCH],
    );

    try {
      const response = await checkout(otherStudent, DECEMBER_BATCH);
      assert.equal(response.status, 409);
      assert.equal(response.body.details.availability, 'CLOSED');
    } finally {
      await server.db.query(
        "UPDATE batches SET start_date = '2026-12-08' WHERE id = $1",
        [DECEMBER_BATCH],
      );
    }
  });
});

describe('enquiries', () => {
  it('stores model paper waitlist sign-ups and rejects counselling requests', async () => {
    const server = await startTestServer();

    try {
      const client = server.createClient();
      const waitlist = await client.request('POST', '/api/enquiries', {
        type: 'MODEL_PAPER_WAITLIST',
        email: 'priya@example.com',
        exam: 'COMMERCE_11_12',
      });
      assert.equal(waitlist.status, 201);
      assert.equal(waitlist.body.enquiry.type, 'MODEL_PAPER_WAITLIST');

      const counselling = await client.request('POST', '/api/enquiries', {
        type: 'COUNSELLING',
        email: 'priya@example.com',
      });
      assert.equal(counselling.status, 400);
      assert.equal(counselling.body.code, 'REQUEST_VALIDATION_FAILED');
    } finally {
      await server.close();
    }
  });
});
