import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { describe, it } from 'node:test';

import { seedCatalogue } from './catalogueSeed.js';
import { openDatabase, runMigrations } from './client.js';
import {
  insertAllDocumentFixtures,
  type InsertedFixtures,
} from '../test/documentFixtures.js';
import { insertDocumentFile } from '../test/documentDb.js';
import { MIGRATIONS } from './migrations.js';
import { SESSION_ONE_ROSTER } from './sessionOneRoster.js';
import { TOPIC_LIBRARY } from './topicLibrary.js';

const CARD_FIELDS_MIGRATION = '007_topic_card_fields';

describe('migration 007: topic card fields', () => {
  it('fills card names, icons and featured ranks on a database seeded before it', async () => {
    const db = await openDatabase(':memory:');
    try {
      // A production-like database: migrated and seeded up to 006
      const before = MIGRATIONS.filter(
        migration => migration.id < CARD_FIELDS_MIGRATION,
      );
      await db.exec(
        'CREATE TABLE schema_migrations (id TEXT PRIMARY KEY, applied_at TIMESTAMPTZ NOT NULL)',
      );
      for (const migration of before) {
        await db.exec(migration.sql);
        await db.query(
          'INSERT INTO schema_migrations (id, applied_at) VALUES ($1, $2)',
          [migration.id, new Date().toISOString()],
        );
      }
      // The seed before 007 wrote no card fields; insert its topics bare
      await db.exec(`
        INSERT INTO subjects (id, slug, name, description, status, position)
          VALUES ('subject_accounts', 'accounts', 'Accounts', '', 'AVAILABLE', 0),
                 ('subject_chemistry', 'chemistry', 'Chemistry', '', 'AVAILABLE', 1);
        INSERT INTO chapters (id, subject_id, title, position)
          VALUES ('chapter_a', 'subject_accounts', 'A', 0),
                 ('chapter_c', 'subject_chemistry', 'C', 0);
        INSERT INTO topics (id, chapter_id, title, summary, level, position) VALUES
          ('topic_accounts_gst_class_11', 'chapter_a', 'Learn GST for Class 11', '', 'Class 11', 0),
          ('topic_chemistry_mole_concept_class_11', 'chapter_c', 'Learn the Mole concept for Class 11', '', 'Class 11', 0),
          ('topic_accounts_trial_balance_class_11', 'chapter_a', 'Learn Trial balance for Class 11', '', 'Class 11', 1);
      `);

      // 007 by itself: later migrations (027) remove non-roster topics
      await runOnly(db, CARD_FIELDS_MIGRATION);

      const rows = await db.all<{
        id: string;
        short_title: string;
        icon: string | null;
        featured_rank: number | null;
      }>('SELECT id, short_title, icon, featured_rank FROM topics ORDER BY id');

      assert.deepEqual(rows, [
        {
          id: 'topic_accounts_gst_class_11',
          short_title: 'GST',
          icon: 'topicGst',
          featured_rank: 1,
        },
        {
          id: 'topic_accounts_trial_balance_class_11',
          short_title: 'Trial balance',
          icon: null,
          featured_rank: null,
        },
        {
          id: 'topic_chemistry_mole_concept_class_11',
          short_title: 'Mole concept',
          icon: 'topicMole',
          featured_rank: 5,
        },
      ]);
    } finally {
      await db.close();
    }
  });

  it('agrees with what the seed writes from the topic library', async () => {
    const db = await openDatabase(':memory:');
    try {
      await runMigrations(db);
      await seedCatalogue(db);
      const rows = await db.all<{
        id: string;
        short_title: string;
        icon: string | null;
        featured_rank: number | null;
      }>('SELECT id, short_title, icon, featured_rank FROM topics');
      const seeded = new Map(rows.map(row => [row.id, row]));

      for (const topic of TOPIC_LIBRARY) {
        const row = seeded.get(topic.id);
        assert.equal(row?.short_title, topic.title, topic.id);
        assert.equal(row?.icon, topic.icon ?? null, topic.id);
        assert.equal(row?.featured_rank, topic.featuredRank ?? null, topic.id);
      }
    } finally {
      await db.close();
    }
  });
});

const MORE_BATCHES_MIGRATION = '008_ray_optics_more_batches';
const RAY_OPTICS_TOPIC_ID = 'topic_physics_ray_optics_class_12';

type BatchRow = {
  id: string;
  name: string;
  schedule_label: string;
  start_date: string;
  start_time: string;
  session_count: number;
  capacity: number;
  status: string;
  position: number;
};

const RAY_OPTICS_BATCHES_SQL = `
  SELECT id, name, schedule_label, start_date, start_time, session_count,
    capacity, status, position
  FROM batches WHERE topic_id = $1 ORDER BY position
`;

// A database migrated up to (not including) the given migration, chosen by
// its position in the list (the order migrations run), not by comparing ids
const migrateBefore = async (
  db: Awaited<ReturnType<typeof openDatabase>>,
  migrationId: string,
) => {
  // The table first: closing an in-memory database that has never run a
  // query does not settle, so a failed assertion must come after it
  await db.exec(
    'CREATE TABLE schema_migrations (id TEXT PRIMARY KEY, applied_at TIMESTAMPTZ NOT NULL)',
  );
  const position = MIGRATIONS.findIndex(item => item.id === migrationId);
  assert.ok(position >= 0, `${migrationId} is a listed migration`);
  for (const migration of MIGRATIONS.slice(0, position)) {
    await db.exec(migration.sql);
    await db.query(
      'INSERT INTO schema_migrations (id, applied_at) VALUES ($1, $2)',
      [migration.id, new Date().toISOString()],
    );
  }
};

// A seeded database on which data migrations have not run yet: they run
// again on the next start. Today's seed needs today's schema, so the
// database is migrated in full and the migrations are marked as not applied.
const seededWithout = async (
  db: Awaited<ReturnType<typeof openDatabase>>,
  ...migrationIds: string[]
) => {
  await runMigrations(db);
  await seedCatalogue(db);
  for (const migrationId of migrationIds) {
    await db.query('DELETE FROM schema_migrations WHERE id = $1', [
      migrationId,
    ]);
  }
};

// Runs one migration on its own, to check what it does by itself (later
// migrations may have changed the same rows since)
const runOnly = async (
  db: Awaited<ReturnType<typeof openDatabase>>,
  migrationId: string,
) => {
  const migration = MIGRATIONS.find(item => item.id === migrationId);
  assert.ok(migration, `${migrationId} is a listed migration`);
  await db.exec(migration.sql);
  await db.query(
    'INSERT INTO schema_migrations (id, applied_at) VALUES ($1, $2)',
    [migration.id, new Date().toISOString()],
  );
};

// Removes the placeholder tutors and batches (see migrations.ts)
const PLACEHOLDER_CLEAN_UP = '026_remove_placeholder_tutors_and_batches';

// The Ray optics December batch as the seed wrote it before 026
const insertRayOpticsDecember = (
  db: Awaited<ReturnType<typeof openDatabase>>,
) =>
  db.query(
    `INSERT INTO batches (id, topic_id, name, schedule_label, start_date, start_time,
       session_count, session_duration_minutes, instructor_name, capacity, status, position)
     VALUES ('batch_physics_ray_optics_class_12_december', $1, 'December batch',
       '1st & 2nd December', '2026-12-01', '10:00', 2, NULL, NULL, 100, 'OPEN', 0)`,
    [RAY_OPTICS_TOPIC_ID],
  );

describe('migration 008: more Ray optics batches', () => {
  it('adds the January and February batches beside December on a seeded database', async () => {
    const db = await openDatabase(':memory:');
    try {
      // Production before 008: seeded with December only
      await seededWithout(db, MORE_BATCHES_MIGRATION);
      await db.query('DELETE FROM batches WHERE topic_id = $1', [
        RAY_OPTICS_TOPIC_ID,
      ]);
      await insertRayOpticsDecember(db);

      await runOnly(db, MORE_BATCHES_MIGRATION);

      const rows = await db.all<BatchRow>(RAY_OPTICS_BATCHES_SQL, [
        RAY_OPTICS_TOPIC_ID,
      ]);
      assert.deepEqual(
        rows.map(row => [row.name, row.schedule_label, row.start_date]),
        [
          ['December batch', '1st & 2nd December', '2026-12-01'],
          ['January batch', '5th & 6th January', '2027-01-05'],
          ['February batch', '2nd & 3rd February', '2027-02-02'],
        ],
      );
    } finally {
      await db.close();
    }
  });

  it("ends with the seed's batches once 026 removes the placeholders", async () => {
    const migrated = await openDatabase(':memory:');
    const seeded = await openDatabase(':memory:');
    try {
      await seededWithout(
        migrated,
        MORE_BATCHES_MIGRATION,
        PLACEHOLDER_CLEAN_UP,
      );
      await migrated.query('DELETE FROM batches WHERE topic_id = $1', [
        RAY_OPTICS_TOPIC_ID,
      ]);
      await insertRayOpticsDecember(migrated);
      await runMigrations(migrated);

      await runMigrations(seeded);
      await seedCatalogue(seeded);

      assert.deepEqual(
        await migrated.all<BatchRow>(RAY_OPTICS_BATCHES_SQL, [
          RAY_OPTICS_TOPIC_ID,
        ]),
        await seeded.all<BatchRow>(RAY_OPTICS_BATCHES_SQL, [
          RAY_OPTICS_TOPIC_ID,
        ]),
      );
    } finally {
      await migrated.close();
      await seeded.close();
    }
  });

  it('adds nothing where Ray optics does not exist yet', async () => {
    const db = await openDatabase(':memory:');
    try {
      await runMigrations(db);
      const { count } = (await db.get<{ count: number }>(
        'SELECT COUNT(*)::int AS count FROM batches',
      )) ?? { count: -1 };
      assert.equal(count, 0);
    } finally {
      await db.close();
    }
  });
});

const TUTORS_MIGRATION = '010_tutors';

describe('migration 010: tutors', () => {
  it("gives every existing topic its subject's tutor", async () => {
    const db = await openDatabase(':memory:');
    try {
      // Production before 010: topics with no tutor
      await migrateBefore(db, TUTORS_MIGRATION);
      await db.exec(`
        INSERT INTO subjects (id, slug, name, description, status, position)
          VALUES ('subject_accounts', 'accounts', 'Accounts', '', 'AVAILABLE', 0),
                 ('subject_new', 'new', 'New', '', 'AVAILABLE', 1);
        INSERT INTO chapters (id, subject_id, title, position)
          VALUES ('chapter_a', 'subject_accounts', 'A', 0),
                 ('chapter_n', 'subject_new', 'N', 0);
        INSERT INTO topics (id, chapter_id, title, summary, level, position) VALUES
          ('topic_gst', 'chapter_a', 'Learn GST for Class 11', '', 'Class 11', 0),
          ('topic_new', 'chapter_n', 'Learn New for Class 11', '', 'Class 11', 0);
      `);

      await runOnly(db, TUTORS_MIGRATION);

      assert.deepEqual(
        await db.all('SELECT id, tutor_id FROM topics ORDER BY id'),
        [
          { id: 'topic_gst', tutor_id: 'tutor_accounts' },
          // A subject with no tutor leaves its topics without one
          { id: 'topic_new', tutor_id: null },
        ],
      );
      const tutor = await db.get<{ name: string; credentials: string[] }>(
        "SELECT name, credentials FROM tutors WHERE id = 'tutor_accounts'",
      );
      assert.equal(typeof tutor?.name, 'string');
      assert.ok((tutor?.credentials.length ?? 0) > 0);
    } finally {
      await db.close();
    }
  });

  it('leaves no invented tutor once 026 has run', async () => {
    const db = await openDatabase(':memory:');
    try {
      await runMigrations(db);
      await seedCatalogue(db);
      const { tutors } = (await db.get<{ tutors: number }>(
        'SELECT COUNT(*)::int AS tutors FROM tutors',
      )) ?? { tutors: -1 };
      assert.equal(tutors, 0);
      const { assigned } = (await db.get<{ assigned: number }>(
        'SELECT COUNT(*)::int AS assigned FROM topics WHERE tutor_id IS NOT NULL',
      )) ?? { assigned: -1 };
      assert.equal(assigned, 0);
    } finally {
      await db.close();
    }
  });
});

describe('migration 026: placeholder tutors and batches', () => {
  it('removes them, but keeps a booked batch as inactive and leaves the roster alone', async () => {
    const db = await openDatabase(':memory:');
    try {
      // Production before 026: the placeholder tutors and batches, one of
      // them booked by a student
      await seededWithout(db, PLACEHOLDER_CLEAN_UP);
      await db.exec(`
        INSERT INTO tutors (id, name, headline, credentials, position)
          VALUES ('tutor_physics', 'Ananya Iyer', 'Physics tutor',
            ARRAY['M.Sc. Physics'], 0);
        UPDATE topics SET tutor_id = 'tutor_physics'
        WHERE id = '${RAY_OPTICS_TOPIC_ID}';
      `);
      await insertRayOpticsDecember(db);
      await db.query(
        `INSERT INTO batches (id, topic_id, name, schedule_label, start_date, start_time,
           session_count, session_duration_minutes, instructor_name, capacity, status, position)
         VALUES ('batch_gst_class_11_december', 'topic_accounts_gst_class_11', 'December batch',
           '8th & 9th December', '2026-12-08', '10:00', 2, NULL, NULL, 100, 'OPEN', 1)`,
      );
      await db.query(
        `INSERT INTO users (id, email, password_hash, created_at, updated_at)
         VALUES ('booked-buyer', 'booked@example.com', NULL, NOW(), NOW())`,
      );
      await db.query(
        `INSERT INTO enrolments (id, user_id, batch_id, status, created_at, updated_at)
         VALUES ('booked', 'booked-buyer', 'batch_gst_class_11_december', 'CONFIRMED', NOW(), NOW())`,
      );

      await runMigrations(db);

      assert.equal(
        (await db.get<{ n: number }>('SELECT COUNT(*)::int AS n FROM tutors'))
          ?.n,
        0,
      );
      assert.equal(
        (
          await db.get<{ n: number }>(
            'SELECT COUNT(*)::int AS n FROM topics WHERE tutor_id IS NOT NULL',
          )
        )?.n,
        0,
      );
      assert.equal(
        await db.get(
          "SELECT id FROM batches WHERE id = 'batch_physics_ray_optics_class_12_december'",
        ),
        null,
      );
      // The booked one stays, closed, with its enrolment
      assert.deepEqual(
        await db.get(
          "SELECT status FROM batches WHERE id = 'batch_gst_class_11_december'",
        ),
        { status: 'INACTIVE' },
      );
      assert.equal(
        (
          await db.get<{ n: number }>(
            "SELECT COUNT(*)::int AS n FROM batches WHERE id ~ '_b[0-9]+$'",
          )
        )?.n,
        43,
      );
    } finally {
      await db.close();
    }
  });
});

const PAYMENT_INTEGRITY_MIGRATION = '011_payment_integrity';

type Db = Awaited<ReturnType<typeof openDatabase>>;

const iso = (value: unknown) =>
  value === null ? null : new Date(value as string).toISOString();

// A buyer with a paid and an unpaid payment, written as the API did before
// migration 011 (no paid_at, no item snapshot, no tax status)
const insertLegacyPayments = async (db: Db) => {
  await db.query(
    `INSERT INTO users (id, email, password_hash, created_at, updated_at)
     VALUES ('legacy-buyer', 'legacy.buyer@example.com', NULL, $1, $1)`,
    ['2026-07-02T04:55:00Z'],
  );
  await db.query(
    `INSERT INTO enrolments (id, user_id, batch_id, status, created_at, updated_at)
     VALUES ('legacy-enrolment', 'legacy-buyer', 'batch_accountancy_rectification_of_errors_class_11_b2',
       'CONFIRMED', $1, $1)`,
    ['2026-07-02T05:00:00Z'],
  );
  const insert = `INSERT INTO payments (id, user_id, enrolment_id, amount_paise, currency,
      provider, provider_order_id, provider_payment_id, status, billing_name,
      billing_email, billing_mobile, billing_state, billing_city, created_at, updated_at)
    VALUES ($1, 'legacy-buyer', 'legacy-enrolment', 12900, 'INR', 'RAZORPAY', $2, $3,
      $4, 'Legacy Buyer', 'legacy.buyer@example.com', '9876543210', 'Rajasthan',
      'Jaipur', $5, $6)`;
  await db.query(insert, [
    'legacy-paid',
    'order_legacy_1',
    'pay_legacy_1',
    'PAID',
    '2026-07-02T05:00:00Z',
    '2026-07-02T05:03:00Z',
  ]);
  await db.query(insert, [
    'legacy-unpaid',
    'order_legacy_2',
    null,
    'CREATED',
    '2026-07-03T06:00:00Z',
    '2026-07-03T06:00:00Z',
  ]);
};

describe('migration 011: payment integrity', () => {
  it('keeps existing payments as they were, estimates paid_at and marks them for CA review', async () => {
    const db = await openDatabase(':memory:');
    try {
      await migrateBefore(db, PAYMENT_INTEGRITY_MIGRATION);
      await seedCatalogue(db);
      await insertLegacyPayments(db);

      await runMigrations(db);

      const rows = await db.all<Record<string, unknown>>(
        `SELECT id, status, amount_paise, created_at, paid_at, paid_at_estimated,
                tax_status, item_description, item_topic_id, item_batch_id,
                unit_price_paise, quantity
         FROM payments ORDER BY id`,
      );
      assert.deepEqual(
        rows.map(row => ({
          ...row,
          created_at: iso(row.created_at),
          paid_at: iso(row.paid_at),
        })),
        [
          {
            id: 'legacy-paid',
            status: 'PAID',
            amount_paise: 12900,
            created_at: '2026-07-02T05:00:00.000Z',
            // The only time on record: the row's last update
            paid_at: '2026-07-02T05:03:00.000Z',
            paid_at_estimated: true,
            tax_status: 'LEGACY_UNREVIEWED',
            // Never filled in from today's catalogue
            item_description: null,
            item_topic_id: null,
            item_batch_id: null,
            unit_price_paise: null,
            quantity: 1,
          },
          {
            id: 'legacy-unpaid',
            status: 'CREATED',
            amount_paise: 12900,
            created_at: '2026-07-03T06:00:00.000Z',
            paid_at: null,
            paid_at_estimated: false,
            tax_status: 'LEGACY_UNREVIEWED',
            item_description: null,
            item_topic_id: null,
            item_batch_id: null,
            unit_price_paise: null,
            quantity: 1,
          },
        ],
      );
    } finally {
      await db.close();
    }
  });

  it('refuses to delete a customer who has payments, and still removes one who has none', async () => {
    const db = await openDatabase(':memory:');
    try {
      await migrateBefore(db, PAYMENT_INTEGRITY_MIGRATION);
      await seedCatalogue(db);
      await insertLegacyPayments(db);
      await runMigrations(db);

      // Refused by a foreign key protecting the payments. PGlite reports the
      // RESTRICT itself (23001); PostgreSQL 16 can report the generic
      // foreign-key code (23503) when the cascade to enrolments meets the
      // payment first. Either way nothing is deleted (checked below).
      await assert.rejects(
        () => db.query("DELETE FROM users WHERE id = 'legacy-buyer'"),
        (error: { code?: string; message?: string }) =>
          (error.code === '23001' || error.code === '23503') &&
          /payments/.test(String(error.message)),
      );
      const { count } = (await db.get<{ count: number }>(
        "SELECT COUNT(*)::int AS count FROM payments WHERE user_id = 'legacy-buyer'",
      )) ?? { count: -1 };
      assert.equal(count, 2);

      await db.query(
        `INSERT INTO users (id, email, password_hash, created_at, updated_at)
         VALUES ('no-payments', 'no.payments@example.com', NULL, NOW(), NOW())`,
      );
      await db.query("DELETE FROM users WHERE id = 'no-payments'");
      assert.ok(
        !(await db.get("SELECT 1 FROM users WHERE id = 'no-payments'")),
        'a customer without payments can still be removed',
      );
    } finally {
      await db.close();
    }
  });

  it('accepts only known tax statuses and positive quantities and unit prices', async () => {
    const db = await openDatabase(':memory:');
    try {
      await migrateBefore(db, PAYMENT_INTEGRITY_MIGRATION);
      await seedCatalogue(db);
      await insertLegacyPayments(db);
      await runMigrations(db);

      for (const change of [
        "tax_status = 'GUESSED'",
        'quantity = 0',
        'unit_price_paise = 0',
      ]) {
        await assert.rejects(
          () =>
            db.query(`UPDATE payments SET ${change} WHERE id = 'legacy-paid'`),
          (error: { code?: string }) => error.code === '23514',
          change,
        );
      }
    } finally {
      await db.close();
    }
  });
});

describe('migration 022: payment refunds provider id uniqueness', () => {
  it('enforces uniqueness on non-null provider_refund_id while allowing multiple nulls', async () => {
    const db = await openDatabase(':memory:');
    try {
      await runMigrations(db);
      await seedCatalogue(db);

      // Create a customer, pre-registration and payment
      await db.query(`
        INSERT INTO users (id, email, password_hash, role, created_at, updated_at)
        VALUES ('user-m22', 'm22@example.com', NULL, 'STUDENT', NOW(), NOW())
      `);
      await db.query(`
        INSERT INTO pre_registrations (id, user_id, topic_id, status, created_at, updated_at)
        VALUES ('prereg-m22', 'user-m22', 'topic_accounts_gst_class_11', 'CONFIRMED', NOW(), NOW())
      `);
      await db.query(`
        INSERT INTO payments (
          id, user_id, amount_paise, currency, status, provider,
          provider_order_id, provider_payment_id, billing_name, billing_email,
          billing_mobile, billing_state, billing_city, customer_type, address_line1, pin_code,
          billing_state_code, item_description, item_topic_id, unit_price_paise,
          pre_registration_id, created_at, updated_at, paid_at
        ) VALUES (
          'pay-m22', 'user-m22', 100000, 'INR', 'PAID', 'RAZORPAY',
          'order_m22', 'pay_rzp_m22', 'Buyer M22', 'm22@example.com',
          '+91 98765 43210', 'Rajasthan', 'Jaipur', 'INDIVIDUAL', '12 Civil Lines', '302006',
          '08', 'Topic GST', 'topic_accounts_gst_class_11', 100000,
          'prereg-m22', NOW(), NOW(), NOW()
        )
      `);

      // 1. Two refunds with NULL provider_refund_id can coexist
      await db.query(`
        INSERT INTO payment_refunds (id, payment_id, amount_paise, currency, status, provider, source, created_at, updated_at)
        VALUES ('rfnd-null-1', 'pay-m22', 10000, 'INR', 'PENDING', 'RAZORPAY', 'FINANCE_ADMIN', NOW(), NOW()),
               ('rfnd-null-2', 'pay-m22', 10000, 'INR', 'PENDING', 'RAZORPAY', 'FINANCE_ADMIN', NOW(), NOW())
      `);

      // 2. Insert refund with a real provider_refund_id
      await db.query(`
        INSERT INTO payment_refunds (id, payment_id, amount_paise, currency, status, provider, provider_refund_id, source, created_at, updated_at)
        VALUES ('rfnd-uniq-1', 'pay-m22', 10000, 'INR', 'PROCESSED', 'RAZORPAY', 'rfnd_rzp_unique_123', 'FINANCE_ADMIN', NOW(), NOW())
      `);

      // 3. Inserting a second refund with the same provider_refund_id must be rejected by unique index (23505)
      await assert.rejects(
        () =>
          db.query(`
            INSERT INTO payment_refunds (id, payment_id, amount_paise, currency, status, provider, provider_refund_id, source, created_at, updated_at)
            VALUES ('rfnd-uniq-2', 'pay-m22', 10000, 'INR', 'PROCESSED', 'RAZORPAY', 'rfnd_rzp_unique_123', 'FINANCE_ADMIN', NOW(), NOW())
          `),
        (err: { code?: string }) => err.code === '23505',
      );
    } finally {
      await db.close();
    }
  });
});

describe('migration 023: provider refund ids are never blank or padded', () => {
  const PAYMENT = `
    INSERT INTO users (id, email, password_hash, role, created_at, updated_at)
    VALUES ('user-m23', 'm23@example.com', NULL, 'STUDENT', NOW(), NOW());
    INSERT INTO pre_registrations (id, user_id, topic_id, status, created_at, updated_at)
    VALUES ('prereg-m23', 'user-m23', 'topic_accounts_gst_class_11', 'CONFIRMED', NOW(), NOW());
    INSERT INTO payments (
      id, user_id, amount_paise, currency, status, provider,
      provider_order_id, provider_payment_id, billing_name, billing_email,
      billing_mobile, billing_state, billing_city, customer_type, address_line1, pin_code,
      billing_state_code, item_description, item_topic_id, unit_price_paise,
      pre_registration_id, created_at, updated_at, paid_at
    ) VALUES (
      'pay-m23', 'user-m23', 100000, 'INR', 'PAID', 'RAZORPAY',
      'order_m23', 'pay_rzp_m23', 'Buyer M23', 'm23@example.com',
      '+91 98765 43210', 'Rajasthan', 'Jaipur', 'INDIVIDUAL', '12 Civil Lines', '302006',
      '08', 'Topic GST', 'topic_accounts_gst_class_11', 100000,
      'prereg-m23', NOW(), NOW(), NOW()
    );`;
  const refund = (id: string, providerRefundId: string | null) =>
    `INSERT INTO payment_refunds (id, payment_id, amount_paise, currency, status, provider, provider_refund_id, source, created_at, updated_at)
     VALUES ('${id}', 'pay-m23', 1000, 'INR', 'PENDING', 'RAZORPAY', ${
       providerRefundId === null ? 'NULL' : `'${providerRefundId}'`
     }, 'FINANCE_ADMIN', NOW(), NOW())`;

  it('refuses a blank or padded provider refund id and accepts a clean one or none', async () => {
    const db = await openDatabase(':memory:');
    try {
      await runMigrations(db);
      await seedCatalogue(db);
      await db.exec(PAYMENT);

      await db.query(refund('r-none', null));
      await db.query(refund('r-clean', 'rfnd_clean_1'));
      for (const [id, value] of [
        ['r-empty', ''],
        ['r-spaces', '   '],
        ['r-padded', ' rfnd_padded '],
      ]) {
        await assert.rejects(
          () => db.query(refund(id, value)),
          (error: { code?: string; constraint?: string }) =>
            error.code === '23514',
          `provider refund id ${JSON.stringify(value)}`,
        );
      }
      // btrim() only strips spaces; tabs and newlines are refused too
      for (const value of ['rfnd_x\n', '\trfnd_x']) {
        await assert.rejects(
          () =>
            db.query(
              `INSERT INTO payment_refunds (id, payment_id, amount_paise, currency, status, provider, provider_refund_id, source, created_at, updated_at)
               VALUES ($1, 'pay-m23', 1000, 'INR', 'PENDING', 'RAZORPAY', $2, 'FINANCE_ADMIN', NOW(), NOW())`,
              [`r-ws-${randomUUID()}`, value],
            ),
          (error: { code?: string }) => error.code === '23514',
          `provider refund id ${JSON.stringify(value)}`,
        );
      }
    } finally {
      await db.close();
    }
  });

  it('upgrades a populated database that already holds a blank id: old row kept, new ones guarded', async () => {
    const db = await openDatabase(':memory:');
    try {
      const before = MIGRATIONS.filter(
        migration => migration.id < '023_payment_refunds_provider_id_clean',
      );
      await db.exec(
        'CREATE TABLE schema_migrations (id TEXT PRIMARY KEY, applied_at TIMESTAMPTZ NOT NULL)',
      );
      for (const migration of before) {
        await db.exec(migration.sql);
        await db.query(
          'INSERT INTO schema_migrations (id, applied_at) VALUES ($1, $2)',
          [migration.id, new Date().toISOString()],
        );
      }
      await seedCatalogue(db);
      await db.exec(PAYMENT);
      // What the R3.1 audit reproduced: a blank id stored by a webhook
      await db.query(refund('r-legacy-blank', '   '));

      await runMigrations(db);

      const kept = await db.get<{ provider_refund_id: string }>(
        `SELECT provider_refund_id FROM payment_refunds WHERE id = 'r-legacy-blank'`,
      );
      assert.equal(kept?.provider_refund_id, '   ');
      const constraint = await db.get<{ convalidated: boolean }>(
        `SELECT convalidated FROM pg_constraint
         WHERE conname = 'payment_refunds_provider_refund_id_clean'`,
      );
      assert.equal(constraint?.convalidated, false);
      await assert.rejects(
        () => db.query(refund('r-new-blank', '')),
        (error: { code?: string }) => error.code === '23514',
      );
    } finally {
      await db.close();
    }
  });

  it('validates the constraint when no existing row breaks it', async () => {
    const db = await openDatabase(':memory:');
    try {
      await runMigrations(db);
      const constraint = await db.get<{ convalidated: boolean }>(
        `SELECT convalidated FROM pg_constraint
         WHERE conname = 'payment_refunds_provider_refund_id_clean'`,
      );
      assert.equal(constraint?.convalidated, true);
    } finally {
      await db.close();
    }
  });
});

describe('migrations 033 and 034: payment exceptions and refund reconciliation state', () => {
  it('033 and 034 preserve existing rows when upgrading from 032 and install reconciliation tables/constraints', async () => {
    const db = await openDatabase(':memory:');
    try {
      await migrateBefore(db, '033_payment_exceptions_refunds');
      await seedCatalogue(db);
      await db.query(
        `INSERT INTO users (id, email, role, created_at, updated_at)
         VALUES ('u-mig-33', 'mig33@example.com', 'STUDENT', '2026-10-01T00:00:00Z', '2026-10-01T00:00:00Z')`,
      );
      await db.query(
        `INSERT INTO pre_registrations (id, user_id, topic_id, status, created_at, updated_at)
         VALUES ('pre-mig-33', 'u-mig-33', 'topic_accounts_gst_class_11', 'CONFIRMED', '2026-10-01T00:00:00Z', '2026-10-01T00:00:00Z')`,
      );
      await db.query(
        `INSERT INTO payments (
           id, user_id, pre_registration_id, amount_paise, currency, provider, provider_order_id,
           provider_payment_id, status, billing_name, billing_email,
           billing_mobile, paid_at, created_at, updated_at
         )
         VALUES (
           'p-mig-33', 'u-mig-33', 'pre-mig-33', 1000, 'INR', 'RAZORPAY', 'ord-mig-33',
           'pay-mig-33', 'PAID', 'Mig User', 'mig33@example.com',
           '+91 98765 43210', '2026-10-01T00:00:00Z', '2026-10-01T00:00:00Z', '2026-10-01T00:00:00Z'
         )`,
      );
      await db.query(
        `INSERT INTO payment_exceptions (id, payment_id, provider_payment_id, kind, status, details, created_at)
         VALUES ('ex-mig-33', 'p-mig-33', 'pay-mig-33', 'CAPTURED_FOR_FULL_BATCH', 'OPEN', '{}'::jsonb, '2026-10-01T00:00:00Z')`,
      );

      await runMigrations(db);

      const keptPayment = await db.get<{ status: string }>(
        `SELECT status FROM payments WHERE id = 'p-mig-33'`,
      );
      assert.equal(keptPayment?.status, 'PAID');
      const keptException = await db.get<{ kind: string }>(
        `SELECT kind FROM payment_exceptions WHERE id = 'ex-mig-33'`,
      );
      assert.equal(keptException?.kind, 'CAPTURED_FOR_FULL_BATCH');

      // 033 adds CAPTURED_THEN_REFUNDED & REFUNDED_AFTER_SEAT_CONFIRMED kinds and NO_ACTION / SEAT_REVOKED resolutions
      await db.query(
        `INSERT INTO payment_exceptions (
           id, payment_id, provider_payment_id, kind, status, resolution,
           resolution_note, resolved_by, resolved_at, details, created_at
         )
         VALUES (
           'ex-mig-33b', 'p-mig-33', 'pay-mig-33', 'CAPTURED_THEN_REFUNDED', 'RESOLVED',
           'SEAT_REVOKED', 'Verified full refund', 'u-mig-33', '2026-10-02T00:00:00Z',
           '{}'::jsonb, '2026-10-02T00:00:00Z'
         )`,
      );
      await db.query(
        `INSERT INTO payment_exceptions (
           id, payment_id, provider_payment_id, kind, status, resolution,
           resolution_note, resolved_by, resolved_at, details, created_at
         )
         VALUES (
           'ex-mig-33c', 'p-mig-33', 'pay-mig-33', 'REFUNDED_AFTER_SEAT_CONFIRMED', 'RESOLVED',
           'NO_ACTION', 'Kept confirmed seat', 'u-mig-33', '2026-10-02T00:00:00Z',
           '{}'::jsonb, '2026-10-02T00:00:00Z'
         )`,
      );

      // 034 creates finance_job_cursors, payment_refund_syncs, and payments_paid_at_id_idx
      await db.query(
        `INSERT INTO finance_job_cursors (job_name, cursor_paid_at, cursor_payment_id, last_run_at, updated_at)
         VALUES ('refund_discovery_daily_90d', '2026-10-01T00:00:00Z', 'p-mig-33', '2026-10-02T00:00:00Z', '2026-10-02T00:00:00Z')`,
      );
      await db.query(
        `INSERT INTO payment_refund_syncs (payment_id, synced_at, refunds_found)
         VALUES ('p-mig-33', '2026-10-02T00:00:00Z', 0)`,
      );
      const idx = await db.get<{ indexname: string }>(
        `SELECT indexname FROM pg_indexes WHERE indexname = 'payments_paid_at_id_idx'`,
      );
      assert.equal(idx?.indexname, 'payments_paid_at_id_idx');
    } finally {
      await db.close();
    }
  });
});

describe('migration 035: payment hardening', () => {
  it('keeps existing exceptions when upgrading from 034, accepts the partial-refund kind and creates the attempts table', async () => {
    const db = await openDatabase(':memory:');
    try {
      await migrateBefore(db, '035_payment_hardening');
      await seedCatalogue(db);
      await db.query(
        `INSERT INTO users (id, email, role, created_at, updated_at)
         VALUES ('u-mig-35', 'mig35@example.com', 'STUDENT', '2026-10-01T00:00:00Z', '2026-10-01T00:00:00Z')`,
      );
      await db.query(
        `INSERT INTO pre_registrations (id, user_id, topic_id, status, created_at, updated_at)
         VALUES ('pre-mig-35', 'u-mig-35', 'topic_accounts_gst_class_11', 'CONFIRMED', '2026-10-01T00:00:00Z', '2026-10-01T00:00:00Z')`,
      );
      await db.query(
        `INSERT INTO payments (
           id, user_id, pre_registration_id, amount_paise, currency, provider, provider_order_id,
           provider_payment_id, status, billing_name, billing_email,
           billing_mobile, paid_at, created_at, updated_at
         )
         VALUES (
           'p-mig-35', 'u-mig-35', 'pre-mig-35', 1000, 'INR', 'RAZORPAY', 'ord-mig-35',
           'pay-mig-35', 'PAID', 'Mig User', 'mig35@example.com',
           '+91 98765 43210', '2026-10-01T00:00:00Z', '2026-10-01T00:00:00Z', '2026-10-01T00:00:00Z'
         )`,
      );
      await db.query(
        `INSERT INTO payment_exceptions (id, payment_id, provider_payment_id, kind, status, details, created_at)
         VALUES ('ex-mig-35', 'p-mig-35', 'pay-mig-35', 'REFUNDED_AFTER_SEAT_CONFIRMED', 'OPEN', '{}'::jsonb, '2026-10-01T00:00:00Z')`,
      );

      await runMigrations(db);

      const kept = await db.get<{ kind: string; status: string }>(
        `SELECT kind, status FROM payment_exceptions WHERE id = 'ex-mig-35'`,
      );
      assert.deepEqual(kept, {
        kind: 'REFUNDED_AFTER_SEAT_CONFIRMED',
        status: 'OPEN',
      });
      await db.query(
        `INSERT INTO payment_exceptions (id, payment_id, provider_payment_id, kind, status, details, created_at)
         VALUES ('ex-mig-35b', 'p-mig-35', 'pay-mig-35', 'PARTIAL_REFUND_AFTER_SEAT_CONFIRMED', 'OPEN', '{}'::jsonb, '2026-10-02T00:00:00Z')`,
      );
      await assert.rejects(() =>
        db.query(
          `INSERT INTO payment_exceptions (id, payment_id, provider_payment_id, kind, status, details, created_at)
           VALUES ('ex-mig-35c', 'p-mig-35', 'pay-mig-35', 'NOT_A_KIND', 'OPEN', '{}'::jsonb, '2026-10-02T00:00:00Z')`,
        ),
      );
      await db.query(
        `INSERT INTO payment_reconciliation_attempts (payment_id, task, attempts, last_attempt_at)
         VALUES ('p-mig-35', 'REFUND_SYNC', 1, '2026-10-02T00:00:00Z')`,
      );
      await assert.rejects(() =>
        db.query(
          `INSERT INTO payment_reconciliation_attempts (payment_id, task, status, last_attempt_at)
           VALUES ('p-mig-35', 'FAILED_CAPTURE_CHECK', 'GONE', '2026-10-02T00:00:00Z')`,
        ),
      );
    } finally {
      await db.close();
    }
  });
});

describe('migration 036: credit notes', () => {
  it('upgrades a populated 035 database: existing invoices and refunds untouched, credit notes guarded', async () => {
    const db = await openDatabase(':memory:');
    try {
      await migrateBefore(db, '036_credit_notes');
      await seedCatalogue(db);
      await db.query(
        `INSERT INTO users (id, email, role, created_at, updated_at)
         VALUES ('u-mig-36', 'mig36@example.com', 'STUDENT', '2026-10-01T00:00:00Z', '2026-10-01T00:00:00Z')`,
      );
      await db.query(
        `INSERT INTO pre_registrations (id, user_id, topic_id, status, created_at, updated_at)
         VALUES ('pre-mig-36', 'u-mig-36', 'topic_accounts_gst_class_11', 'CONFIRMED', '2026-10-01T00:00:00Z', '2026-10-01T00:00:00Z')`,
      );
      await db.query(
        `INSERT INTO tax_quotes (
           id, quote_key, customer_email, item_type, item_id, customer_type,
           taxable_amount_paise, gst_rate_basis_points, cgst_paise, sgst_paise,
           igst_paise, total_gst_paise, total_amount_paise, supplier_state_code,
           place_of_supply_state_code, supply_type, sac_code, calculation_version,
           rounding_policy, status, expires_at, created_at)
         VALUES ('q-mig-36', 'k', 'mig36@example.com', 'TOPIC', 'topic_accounts_gst_class_11',
           'INDIVIDUAL', 10000, 1800, 900, 900, 0, 1800, 11800, '08', '08', 'INTRA_STATE',
           '999293', 'v1', 'HALF_UP_COMPONENT_SUM', 'CONSUMED',
           '2026-10-02T00:00:00Z', '2026-10-01T00:00:00Z')`,
      );
      await db.query(
        `INSERT INTO payments (
           id, user_id, pre_registration_id, amount_paise, currency, provider, provider_order_id,
           provider_payment_id, status, billing_name, billing_email,
           billing_mobile, paid_at, created_at, updated_at
         )
         VALUES (
           'p-mig-36', 'u-mig-36', 'pre-mig-36', 11800, 'INR', 'RAZORPAY', 'ord-mig-36',
           'pay-mig-36', 'PAID', 'Mig User', 'mig36@example.com',
           '+91 98765 43210', '2026-10-01T00:00:00Z', '2026-10-01T00:00:00Z', '2026-10-01T00:00:00Z'
         )`,
      );
      await db.query(
        `UPDATE payments SET tax_status = 'QUOTED', tax_quote_id = 'q-mig-36' WHERE id = 'p-mig-36'`,
      );
      await db.query(
        `INSERT INTO invoice_sequences (fiscal_year, current_sequence) VALUES ('26-27', 1)`,
      );
      await db.transaction(async tx => {
        await tx.query(
          `INSERT INTO invoices (id, invoice_number, payment_id, fiscal_year, sequence_number,
             time_of_supply, issued_at, status, created_at, updated_at)
           VALUES ('inv-mig-36', 'INV/26-27/000001', 'p-mig-36', '26-27', 1,
             '2026-10-01T00:00:00Z', '2026-10-01T00:00:00Z', 'ISSUED',
             '2026-10-01T00:00:00Z', '2026-10-01T00:00:00Z')`,
        );
        await tx.query(
          `INSERT INTO payment_tax_snapshots (
             id, payment_id, invoice_id, quote_id, supplier_legal_name, supplier_gstin,
             supplier_state_code, supplier_address, recipient_name, recipient_email,
             recipient_mobile, recipient_customer_type, recipient_address_line1,
             recipient_city, recipient_state, recipient_state_code, recipient_pin_code,
             place_of_supply_state_code, supply_type, sac_code, taxable_amount_paise,
             gst_rate_basis_points, cgst_rate_basis_points, cgst_paise,
             sgst_rate_basis_points, sgst_paise, igst_rate_basis_points, igst_paise,
             total_gst_paise, total_amount_paise, calculation_version, rounding_policy,
             created_at)
           VALUES ('snap-mig-36', 'p-mig-36', 'inv-mig-36', 'q-mig-36', 'Supplier', '08AAGCL9166P1ZL',
             '08', 'Addr', 'Mig User', 'mig36@example.com', '+91 98765 43210', 'INDIVIDUAL',
             'Line 1', 'Jaipur', 'Rajasthan', '08', '302006', '08', 'INTRA_STATE', '999293',
             10000, 1800, 900, 900, 900, 900, 0, 0, 1800, 11800, 'v1',
             'HALF_UP_COMPONENT_SUM', '2026-10-01T00:00:00Z')`,
        );
      });
      await db.query(
        `INSERT INTO payment_refunds (id, payment_id, provider, provider_refund_id, amount_paise,
           currency, status, source, created_at, updated_at, processed_at)
         VALUES ('rf-mig-36', 'p-mig-36', 'RAZORPAY', 'rfnd_mig_36', 5900, 'INR', 'PROCESSED',
           'FINANCE_ADMIN', '2026-10-02T00:00:00Z', '2026-10-02T00:00:00Z', '2026-10-02T00:00:00Z')`,
      );

      await runMigrations(db);

      // Everything that existed is as it was
      assert.equal(
        (
          await db.get<{ n: number | string }>(
            'SELECT COUNT(*) AS n FROM invoices',
          )
        )?.n,
        1,
      );
      assert.equal(
        (
          await db.get<{ status: string }>(
            `SELECT status FROM payment_refunds WHERE id = 'rf-mig-36'`,
          )
        )?.status,
        'PROCESSED',
      );
      assert.equal(
        (
          await db.get<{ n: number | string }>(
            'SELECT COUNT(*) AS n FROM credit_notes',
          )
        )?.n,
        0,
      );

      // The refund can now be credited, exactly once, with the number
      // allocated from its own sequence
      await db.query(
        `INSERT INTO credit_note_sequences (fiscal_year, current_sequence) VALUES ('26-27', 1)`,
      );
      const insert = (
        id: string,
        total: number,
        taxable: number,
        gst: number,
      ) =>
        db.query(
          `INSERT INTO credit_notes (id, credit_note_number, invoice_id, payment_id, refund_id,
             fiscal_year, sequence_number, issued_at, taxable_amount_paise, cgst_paise,
             sgst_paise, igst_paise, total_gst_paise, total_amount_paise,
             cgst_rate_basis_points, sgst_rate_basis_points, igst_rate_basis_points,
             calculation_version, rounding_policy, reason, created_at)
           VALUES ($1, 'CN/26-27/000001', 'inv-mig-36', 'p-mig-36', 'rf-mig-36',
             '26-27', 1, '2026-10-03T00:00:00Z', $3, $4, $4, 0, $5, $2, 900, 900, 0, 'v1',
             'PROPORTIONAL_COMPONENT_HALF_UP_TAXABLE_BALANCING', 'REFUND_PROCESSED',
             '2026-10-03T00:00:00Z')`,
          [id, total, taxable, gst / 2, gst],
        );
      await assert.rejects(insert('cn-bad', 5900, 5000, 900 + 1)); // 5000 + 901 != 5900
      await insert('cn-ok', 5900, 5000, 900);
      await assert.rejects(insert('cn-dup', 5900, 5000, 900));
      await assert.rejects(db.query(`DELETE FROM credit_notes`), /immutable/);

      await db.query(
        `INSERT INTO credit_note_issuance_attempts (refund_id, attempts, last_error, last_attempt_at, next_attempt_at)
         VALUES ('rf-mig-36', 1, 'x', '2026-10-03T00:00:00Z', '2026-10-03T01:00:00Z')`,
      );
    } finally {
      await db.close();
    }
  });
});

describe('migration 037: document files', () => {
  const TABLES = [
    'users',
    'payments',
    'payment_refunds',
    'payment_tax_snapshots',
    'invoices',
    'invoice_sequences',
    'credit_notes',
    'credit_note_sequences',
  ];
  const digest = async (db: Awaited<ReturnType<typeof openDatabase>>) => {
    const out: Record<string, string> = {};
    for (const table of TABLES) {
      const row = await db.get<{ h: string }>(
        `SELECT md5(COALESCE(string_agg(t::text, '|' ORDER BY t::text), '')) AS h
         FROM ${table} t`,
      );
      out[table] = String(row?.h);
    }
    return out;
  };

  it('upgrades a populated 036 database: every financial row untouched, document_files empty and guarded', async () => {
    const db = await openDatabase(':memory:');
    try {
      await migrateBefore(db, '037_document_files');
      await seedCatalogue(db);
      const fx: InsertedFixtures = await insertAllDocumentFixtures(db);
      const before = await digest(db);
      assert.ok(Object.values(before).every(Boolean));
      assert.equal(
        (
          await db.get<{ n: string | number }>(
            `SELECT COUNT(*) AS n FROM information_schema.tables WHERE table_name = 'document_files'`,
          )
        )?.n.toString(),
        '0',
      );

      await runMigrations(db);

      assert.deepEqual(await digest(db), before);
      assert.equal(
        Number(
          (
            await db.get<{ n: number | string }>(
              'SELECT COUNT(*) AS n FROM document_files',
            )
          )?.n,
        ),
        0,
      );
      await insertDocumentFile(db, {
        id: 'doc-mig-37',
        invoiceId: fx.invoices.intra.invoiceId,
      });
      await assert.rejects(db.query('DELETE FROM document_files'), /immutable/);
      await assert.rejects(
        insertDocumentFile(db, { invoiceId: fx.invoices.intra.invoiceId }),
        /duplicate key/,
      );
    } finally {
      await db.close();
    }
  });
});

const ROSTER_QNA_MIGRATION = '031_roster_topic_qna_lesson';
const QNA_LESSON_TITLE = 'Q&A session';
const ROSTER_TOPIC_IDS = new Set(
  SESSION_ONE_ROSTER.map(({ topicId }) => topicId),
);

describe('Q&A curriculum for roster topics', () => {
  it('adds one Q&A item to every topic represented in the batch roster', () => {
    for (const topicId of ROSTER_TOPIC_IDS) {
      const topic = TOPIC_LIBRARY.find(item => item.id === topicId);
      assert.ok(topic, `${topicId} exists in the topic library`);
      assert.equal(
        topic.lessons.filter(lesson => lesson === QNA_LESSON_TITLE).length,
        1,
        topicId,
      );
      assert.equal(topic.lessons.at(-1), QNA_LESSON_TITLE, topicId);
    }

    const topicWithoutRosterBatches = TOPIC_LIBRARY.find(
      topic => topic.id === 'topic_accounts_gst_class_11',
    );
    assert.ok(topicWithoutRosterBatches);
    assert.ok(!topicWithoutRosterBatches.lessons.includes(QNA_LESSON_TITLE));
  });

  it('backfills each published roster topic once without changing batch schedules', async () => {
    const db = await openDatabase(':memory:');
    try {
      await seededWithout(db, ROSTER_QNA_MIGRATION);
      await db.query('DELETE FROM lessons WHERE title = $1', [
        QNA_LESSON_TITLE,
      ]);

      const batchSnapshot = async () =>
        db.all<Record<string, unknown>>(
          `SELECT id, topic_id, schedule_label, start_date, start_time,
                  session_count, session_duration_minutes, status, position
           FROM batches ORDER BY id`,
        );
      const batchesBefore = await batchSnapshot();

      await runOnly(db, ROSTER_QNA_MIGRATION);
      const migration = MIGRATIONS.find(
        item => item.id === ROSTER_QNA_MIGRATION,
      );
      assert.ok(migration);
      await db.exec(migration.sql);

      const rows = await db.all<{
        id: string;
        topic_id: string;
        title: string;
        duration_minutes: number | null;
        position: number;
      }>(
        `SELECT id, topic_id, title, duration_minutes, position
         FROM lessons WHERE title = $1 ORDER BY topic_id`,
        [QNA_LESSON_TITLE],
      );
      assert.equal(rows.length, ROSTER_TOPIC_IDS.size);
      assert.deepEqual(
        new Set(rows.map(row => row.topic_id)),
        ROSTER_TOPIC_IDS,
      );
      for (const row of rows) {
        assert.equal(row.id, `lesson_${row.topic_id.replace(/^topic_/, '')}_5`);
        assert.equal(row.duration_minutes, null);
        assert.equal(row.position, 4);
      }

      assert.deepEqual(
        await db.all(
          `SELECT id, topic_id, schedule_label, start_date, start_time,
                  session_count, session_duration_minutes, status, position
           FROM batches ORDER BY id`,
        ),
        batchesBefore,
      );
      assert.equal(
        await db.get(
          `SELECT 1 FROM lessons
           WHERE topic_id = 'topic_accounts_gst_class_11'
             AND title = $1`,
          [QNA_LESSON_TITLE],
        ),
        null,
      );

      await seedCatalogue(db);
      const seededQnaCount = await db.get<{ count: number }>(
        `SELECT COUNT(*)::int AS count FROM lessons WHERE title = $1`,
        [QNA_LESSON_TITLE],
      );
      assert.equal(seededQnaCount?.count, ROSTER_TOPIC_IDS.size);
    } finally {
      await db.close();
    }
  });
});

// Two lines of work added migrations 028 onwards at the same time: main's
// topic tests, contact details, session history, roster changes and
// stand-alone topic tests, and the production-readiness branch's sign-up
// codes, payment exceptions, credit notes and documents. They were merged
// with their ids and SQL unchanged, so the numeric prefix 028 to 033 appears
// twice. The runner records each
// migration by its whole id and applies the ones not yet recorded, in list
// order, so that is safe: but an id must never repeat, and either line's
// migrations must be able to run first.
describe('migration list after merging two lines of work', () => {
  const MAIN_LINE = new Set([
    '028_topic_test_attempts',
    '029_account_contact_and_optional_address',
    '030_auth_session_history',
    '031_roster_topic_qna_lesson',
    '032_quadratic_equations_january_batches',
    '033_topic_tests_stand_alone',
  ]);

  it('never repeats a migration id', () => {
    const ids = MIGRATIONS.map(item => item.id);
    assert.equal(new Set(ids).size, ids.length);
  });

  it('keeps every id as "<number>_<name>", in a number order that only repeats 028 to 033', () => {
    const numbers = MIGRATIONS.map(item => Number(item.id.slice(0, 3)));
    for (const [index, id] of MIGRATIONS.map(item => item.id).entries()) {
      assert.match(id, /^\d{3}_[a-z0-9_]+$/, id);
      if (index > 0) {
        assert.ok(
          numbers[index]! >= numbers[index - 1]! - 10,
          `${id} is not far out of order`,
        );
      }
    }
    const repeated = numbers.filter(
      (number, index) => numbers.indexOf(number) !== index,
    );
    assert.deepEqual(
      [...new Set(repeated)].sort(),
      [28, 29, 30, 31, 32, 33],
      'only the merged range repeats a prefix',
    );
  });

  const schemaOf = async (
    migrations: readonly (typeof MIGRATIONS)[number][],
  ) => {
    const fresh = await openDatabase(':memory:');
    try {
      // An unmigrated database: replay `migrations` in the given order
      await fresh.exec(
        'CREATE TABLE schema_migrations (id TEXT PRIMARY KEY, applied_at TIMESTAMPTZ NOT NULL)',
      );
      for (const migration of migrations) {
        await fresh.exec(migration.sql);
        await fresh.query(
          'INSERT INTO schema_migrations (id, applied_at) VALUES ($1, $2)',
          [migration.id, new Date().toISOString()],
        );
      }
      const columns = await fresh.all<{ line: string }>(
        `SELECT table_name || '.' || column_name || ':' || data_type || ':' || is_nullable AS line
         FROM information_schema.columns WHERE table_schema = 'public'
         ORDER BY 1`,
      );
      const constraints = await fresh.all<{ line: string }>(
        `SELECT conrelid::regclass::text || ' ' || conname || ' ' || pg_get_constraintdef(oid) AS line
         FROM pg_constraint WHERE connamespace = 'public'::regnamespace
         ORDER BY 1`,
      );
      return {
        columns: columns.map(row => row.line),
        constraints: constraints.map(row => row.line),
      };
    } finally {
      await fresh.close();
    }
  };

  it('builds the same schema whichever line runs first', async () => {
    const mainLast = MIGRATIONS.filter(item => !MAIN_LINE.has(item.id)).concat(
      MIGRATIONS.filter(item => MAIN_LINE.has(item.id)),
    );
    // The numbers up to 027 are shared; "038" depends only on our line
    const [actual, reordered] = await Promise.all([
      schemaOf(MIGRATIONS),
      schemaOf(mainLast),
    ]);
    assert.deepEqual(actual.columns, reordered.columns);
    assert.deepEqual(actual.constraints, reordered.constraints);
    assert.ok(
      actual.columns.some(line => line.startsWith('test_attempts.')),
      'test attempts are there',
    );
    assert.ok(
      actual.columns.some(line => line.startsWith('credit_notes.')),
      'credit notes are there',
    );
  });
});

describe('migration 038: sign-up requests keep their contact details', () => {
  it('stores all four details or none, and a PIN code in the 6-digit form', async () => {
    const db = await openDatabase(':memory:');
    try {
      await runMigrations(db);
      const insert = (id: string, extra: string) =>
        db.query(
          `INSERT INTO sign_up_verifications (id, email, created_at, expires_at${extra.split('|')[0]})
           VALUES ($1, $2, now(), now() + interval '1 hour'${extra.split('|')[1]})`,
          [id, `${id}@example.com`],
        );
      await insert('none', '|');
      await insert(
        'all',
        ", mobile, state, city, pin_code|, '+91 98765 43210', 'Rajasthan', 'Jaipur', '302006'",
      );
      await assert.rejects(
        insert('partial', ", mobile|, '+91 98765 43210'"),
        /sign_up_verifications_contact_all_or_none/,
      );
      await assert.rejects(
        insert(
          'badpin',
          ", mobile, state, city, pin_code|, '+91 98765 43210', 'Rajasthan', 'Jaipur', '12345'",
        ),
        /pin_code/,
      );
    } finally {
      await db.close();
    }
  });
});

describe('migration 033: topic tests stand on their own', () => {
  it("keeps each attempt's test name and lets a test have no catalogue topic", async () => {
    const db = await openDatabase(':memory:');
    try {
      await migrateBefore(db, '033_topic_tests_stand_alone');
      await seedCatalogue(db);
      await db.query(
        `INSERT INTO users (id, email, password_hash, created_at, updated_at)
         VALUES ('tester', 'tester@example.com', NULL, NOW(), NOW())`,
      );
      await db.query(
        `INSERT INTO test_attempts (id, user_id, topic_id, status, created_at, updated_at)
         VALUES ('sold', 'tester', 'topic_physics_ray_optics_class_12',
                 'CONFIRMED', NOW(), NOW())`,
      );

      await runMigrations(db);

      const sold = await db.get<{ topic_title: string }>(
        "SELECT topic_title FROM test_attempts WHERE id = 'sold'",
      );
      assert.equal(sold?.topic_title, 'Learn Ray optics for Class 12');

      // A test that is not a catalogue topic can now be bought
      await db.query(
        `INSERT INTO test_attempts
           (id, user_id, topic_id, topic_title, status, created_at, updated_at)
         VALUES ('new', 'tester', 'topic_mathematics_rational_numbers_class_8',
                 'Learn Rational numbers for Class 8', 'PENDING_PAYMENT', NOW(), NOW())`,
      );
      const count = await db.get<{ n: number }>(
        'SELECT COUNT(*)::int AS n FROM test_attempts',
      );
      assert.equal(count?.n, 2);
    } finally {
      await db.close();
    }
  });
});

describe('migration 040: CA Foundation and Quantitative Aptitude', () => {
  const CA_TOPIC_IDS = [
    'topic_economics_business_cycles_ca_cpt',
    'topic_mathematics_logarithms_ca_cpt',
    'topic_mathematics_time_and_work_ca_cpt',
  ];

  it('renames only the level, keeping every id, price, batch and other topic as it was', async () => {
    const db = await openDatabase(':memory:');
    try {
      // A production database seeded before the rename
      await seededWithout(db, '040_ca_foundation_and_quantitative_aptitude');
      await db.query(
        "UPDATE topics SET level = 'CA-CPT' WHERE id = ANY($1::text[])",
        [CA_TOPIC_IDS],
      );
      await db.query(
        "UPDATE subjects SET name = 'Mathematics' WHERE id = 'subject_mathematics'",
      );
      const subjectsBefore = await db.all<Record<string, unknown>>(
        'SELECT * FROM subjects ORDER BY id',
      );
      const topicsBefore = await db.all<Record<string, unknown>>(
        'SELECT * FROM topics ORDER BY id',
      );
      const batchesBefore = await db.all<Record<string, unknown>>(
        'SELECT * FROM batches ORDER BY id',
      );

      await runOnly(db, '040_ca_foundation_and_quantitative_aptitude');

      const topicsAfter = await db.all<Record<string, unknown>>(
        'SELECT * FROM topics ORDER BY id',
      );
      assert.deepEqual(
        topicsAfter
          .filter(topic => topic.level === 'CA Foundation')
          .map(topic => topic.id),
        CA_TOPIC_IDS,
      );
      assert.equal(
        topicsAfter.some(topic => topic.level === 'CA-CPT'),
        false,
      );
      // Everything but the level is unchanged, and other topics entirely
      assert.deepEqual(
        topicsAfter.map(({ level: _level, ...rest }) => rest),
        topicsBefore.map(({ level: _level, ...rest }) => rest),
      );
      assert.deepEqual(
        topicsAfter.filter(topic => !CA_TOPIC_IDS.includes(String(topic.id))),
        topicsBefore.filter(topic => !CA_TOPIC_IDS.includes(String(topic.id))),
      );
      assert.deepEqual(
        await db.all('SELECT * FROM batches ORDER BY id'),
        batchesBefore,
      );
      // The subject: only its name, and no other subject
      const subjectsAfter = await db.all<Record<string, unknown>>(
        'SELECT * FROM subjects ORDER BY id',
      );
      assert.deepEqual(
        subjectsAfter.map(subject => ({ ...subject, name: null })),
        subjectsBefore.map(subject => ({ ...subject, name: null })),
      );
      assert.deepEqual(
        subjectsAfter
          .filter(
            subject =>
              subject.name !==
              subjectsBefore.find(b => b.id === subject.id)?.name,
          )
          .map(subject => [subject.id, subject.slug, subject.name]),
        [['subject_mathematics', 'mathematics', 'Quantitative Aptitude']],
      );

      // Running it again changes nothing
      await db.exec(
        MIGRATIONS.find(
          item => item.id === '040_ca_foundation_and_quantitative_aptitude',
        )!.sql,
      );
      assert.deepEqual(
        await db.all('SELECT * FROM topics ORDER BY id'),
        topicsAfter,
      );
    } finally {
      await db.close();
    }
  });

  it('agrees with the seed, which writes CA Foundation', () => {
    const levels = TOPIC_LIBRARY.filter(topic =>
      CA_TOPIC_IDS.includes(topic.id),
    ).map(topic => topic.level);
    assert.deepEqual(levels, [
      'CA Foundation',
      'CA Foundation',
      'CA Foundation',
    ]);
    assert.equal(
      TOPIC_LIBRARY.some(topic => topic.level === 'CA-CPT'),
      false,
    );
  });
});
