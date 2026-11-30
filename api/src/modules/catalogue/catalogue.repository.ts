import type { AppContext } from '../../app/context.js';
import type {
  Batch,
  BatchAvailability,
  Chapter,
  Lesson,
  Price,
  Subject,
  Topic,
  Tutor,
} from '../../contracts/catalogue.js';
import type { DatabaseClient, Row } from '../../db/client.js';
import { RETIRED_TOPIC_IDS } from '../../db/retiredTopics.js';
import { TOPIC_TEST_IDS, TOPIC_TEST_PRICE_PAISE } from '../../db/topicTests.js';

export type {
  Batch,
  BatchAvailability,
  Chapter,
  Lesson,
  Price,
  Subject,
  Topic,
  Tutor,
};

export const BATCH_AVAILABILITY = {
  open: 'OPEN',
  full: 'FULL',
  closed: 'CLOSED',
  upcoming: 'UPCOMING',
  inactive: 'INACTIVE',
} as const satisfies Record<string, BatchAvailability>;

const toNullableString = (value: unknown) =>
  value === null || value === undefined ? null : String(value);

const toNullableNumber = (value: unknown) =>
  value === null || value === undefined ? null : Number(value);

export const toPrice = (amount: unknown, taxLabel: unknown): Price | null =>
  amount === null || amount === undefined
    ? null
    : {
        amountPaise: Number(amount),
        currency: 'INR',
        taxLabel: toNullableString(taxLabel),
      };

// Whether a batch's first class has begun, in India Standard Time.
// Registration closes at that moment. A batch without a start time closes
// at the start of its date; one with an unreadable date or time counts as
// started, so it is never sold by mistake.
const hasBatchStarted = (row: Row, now: Date) => {
  const startDate = toNullableString(row.start_date);
  if (startDate === null) return false;

  const startTime = toNullableString(row.start_time) ?? '00:00';
  if (
    !/^\d{4}-\d{2}-\d{2}$/.test(startDate) ||
    !/^(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d)?$/.test(startTime)
  ) {
    return true;
  }

  const time = startTime.length === 5 ? `${startTime}:00` : startTime;
  const startsAt = Date.parse(`${startDate}T${time}+05:30`);
  return !Number.isFinite(startsAt) || startsAt <= now.getTime();
};

// Availability is always derived on the server from the stored status, the
// start time and the live seat count — never trusted from the client.
export const resolveBatchAvailability = (
  row: Row,
  activeEnrolments: number,
  now: Date,
): BatchAvailability => {
  if (row.status === 'INACTIVE') return BATCH_AVAILABILITY.inactive;
  if (hasBatchStarted(row, now)) return BATCH_AVAILABILITY.closed;
  if (row.status === 'UPCOMING') return BATCH_AVAILABILITY.upcoming;

  const capacity = toNullableNumber(row.capacity);
  if (capacity !== null && activeEnrolments >= capacity) {
    return BATCH_AVAILABILITY.full;
  }

  return BATCH_AVAILABILITY.open;
};

// An unpaid enrolment holds its seat for this long after checkout starts.
// Abandoned checkouts then stop counting, so a batch never looks full with
// seats nobody paid for. Paid (confirmed) seats always count.
export const SEAT_HOLD_MINUTES = 30;

const holdCutoff = (now: Date) =>
  new Date(now.getTime() - SEAT_HOLD_MINUTES * 60 * 1000).toISOString();

// Seats taken: confirmed, or unpaid and still within the hold
const SEAT_TAKEN = `(status = 'CONFIRMED'
  OR (status = 'PENDING_PAYMENT' AND updated_at > $1::timestamptz))`;

const countActiveEnrolments = async (db: DatabaseClient, now: Date) => {
  const rows = await db.all(
    `SELECT batch_id, COUNT(*) AS taken FROM enrolments
     WHERE ${SEAT_TAKEN} GROUP BY batch_id`,
    [holdCutoff(now)],
  );
  return new Map(rows.map(row => [String(row.batch_id), Number(row.taken)]));
};

export const toBatch = (
  row: Row,
  activeEnrolments: number,
  now: Date,
): Batch => {
  const capacity = toNullableNumber(row.capacity);

  return {
    id: String(row.id),
    name: String(row.name),
    scheduleLabel: String(row.schedule_label),
    startDate: toNullableString(row.start_date),
    startTime: toNullableString(row.start_time),
    sessionCount: toNullableNumber(row.session_count),
    sessionDurationMinutes: toNullableNumber(row.session_duration_minutes),
    instructorName: toNullableString(row.instructor_name),
    capacity,
    seatsRemaining:
      capacity === null ? null : Math.max(capacity - activeEnrolments, 0),
    availability: resolveBatchAvailability(row, activeEnrolments, now),
  };
};

export const toTopicSummary = (row: Row) => ({
  id: String(row.id),
  title: String(row.title),
  // Topics added outside the seed have no card name; their title stands in
  shortTitle: String(row.short_title ?? row.title),
  summary: String(row.summary),
  level: toNullableString(row.level),
  icon: toNullableString(row.icon),
  featuredRank: toNullableNumber(row.featured_rank),
  price: toPrice(row.price_paise, row.price_tax_label),
});

export const toTutor = (row: Row): Tutor => ({
  id: String(row.id),
  name: String(row.name),
  headline: String(row.headline),
  credentials: Array.isArray(row.credentials)
    ? row.credentials.map(String)
    : [],
  photoUrl: toNullableString(row.photo_url),
});

export const toLesson = (row: Row): Lesson => ({
  id: String(row.id),
  title: String(row.title),
  durationMinutes: toNullableNumber(row.duration_minutes),
});

const groupBy = <T>(rows: Row[], key: string, map: (row: Row) => T) =>
  rows.reduce((groups, row) => {
    const groupKey = String(row[key]);
    groups.set(groupKey, [...(groups.get(groupKey) ?? []), map(row)]);
    return groups;
  }, new Map<string, T[]>());

export const getCatalogue = async ({
  db,
  now,
}: AppContext): Promise<Subject[]> => {
  const currentTime = now();
  const taken = await countActiveEnrolments(db, currentTime);

  const [
    lessonsRows,
    batchesRows,
    topicsRows,
    chaptersRows,
    subjectsRows,
    tutorsRows,
  ] = await Promise.all([
    db.all('SELECT * FROM lessons ORDER BY position'),
    db.all('SELECT * FROM batches ORDER BY position'),
    db.all('SELECT * FROM topics ORDER BY position'),
    db.all('SELECT * FROM chapters ORDER BY position'),
    db.all('SELECT * FROM subjects ORDER BY position'),
    db.all('SELECT * FROM tutors ORDER BY position'),
  ]);

  const tutorsById = new Map(
    tutorsRows.map(row => [String(row.id), toTutor(row)] as const),
  );

  const lessonsByTopic = groupBy(lessonsRows, 'topic_id', toLesson);
  const batchesByTopic = groupBy(batchesRows, 'topic_id', row =>
    toBatch(row, taken.get(String(row.id)) ?? 0, currentTime),
  );
  // Retired topics are kept for old orders but never offered
  const offeredTopics = topicsRows.filter(
    row => !RETIRED_TOPIC_IDS.has(String(row.id)),
  );
  const topicsByChapter = groupBy(
    offeredTopics,
    'chapter_id',
    (row): Topic => ({
      ...toTopicSummary(row),
      testPrice: TOPIC_TEST_IDS.has(String(row.id))
        ? toPrice(TOPIC_TEST_PRICE_PAISE, null)
        : null,
      tutor:
        row.tutor_id === null
          ? null
          : (tutorsById.get(String(row.tutor_id)) ?? null),
      lessons: lessonsByTopic.get(String(row.id)) ?? [],
      batches: batchesByTopic.get(String(row.id)) ?? [],
    }),
  );
  const chaptersBySubject = groupBy(
    chaptersRows,
    'subject_id',
    (row): Chapter => ({
      id: String(row.id),
      title: String(row.title),
      topics: topicsByChapter.get(String(row.id)) ?? [],
    }),
  );

  return subjectsRows.map((row): Subject => ({
    id: String(row.id),
    slug: String(row.slug),
    name: String(row.name),
    description: String(row.description),
    status: row.status === 'UPCOMING' ? 'UPCOMING' : 'AVAILABLE',
    listPrice: toPrice(row.list_price_paise, row.list_price_tax_label),
    chapters: chaptersBySubject.get(String(row.id)) ?? [],
  }));
};

export const listTopicLessons = (db: DatabaseClient, topicId: string) =>
  db.all<Row>('SELECT * FROM lessons WHERE topic_id = $1 ORDER BY position', [
    topicId,
  ]);

export const getBatchRow = async (db: DatabaseClient, batchId: string) => {
  return (
    (await db.get('SELECT * FROM batches WHERE id = $1', [batchId])) ?? null
  );
};

// The batch row, locked until the transaction ends. Everything that takes
// a seat (a new hold, a renewed hold, a confirmation at capture) locks it
// before counting seats, so two transactions cannot both see the last free
// seat: the second waits, and its count (a new statement under READ
// COMMITTED) includes the seat the first one took.
export const lockBatchRow = async (tx: DatabaseClient, batchId: string) =>
  (await tx.get('SELECT * FROM batches WHERE id = $1 FOR UPDATE', [batchId])) ??
  null;

// excludeEnrolmentId leaves out the student's own seat, when renewing it
export const countActiveEnrolmentsForBatch = async (
  db: DatabaseClient,
  batchId: string,
  now: Date,
  excludeEnrolmentId: string | null = null,
) => {
  const row = await db.get(
    `SELECT COUNT(*) AS taken FROM enrolments
     WHERE ${SEAT_TAKEN} AND batch_id = $2
       AND ($3::text IS NULL OR id <> $3::text)`,
    [holdCutoff(now), batchId, excludeEnrolmentId],
  );
  return Number(row?.taken ?? 0);
};

export type { Row };
