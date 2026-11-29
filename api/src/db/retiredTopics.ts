// Topics the academy no longer teaches. They stay in the database for any
// order, invoice or report that names them, but the catalogue leaves them
// out and checkout refuses them (a seat, a pre-registration or a topic
// test). GST was retired in November 2026.
export const RETIRED_TOPIC_IDS: ReadonlySet<string> = new Set([
  'topic_accounts_gst_class_11',
]);
