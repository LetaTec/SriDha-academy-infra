// A last line of defence: whatever an event is built from, personal data
// must not reach Google. Events are built from fixed, non-personal fields
// (topic ids, prices, campaign labels), so this should never change
// anything. If it does, the offending parameter is dropped (never the whole
// event), so a mistake elsewhere leaks nothing.

const FORBIDDEN_KEYS =
  /(^|_)(email|e_?mail|phone|mobile|msisdn|name|first_?name|last_?name|full_?name|password|passwd|otp|code|token|jwt|secret|authorization|cookie|address|pin_?code|gstin|card|cvv|upi|user_?id)(_|$)/i;

// Fields that legitimately hold ids and are not scanned for phone numbers
// (an id can contain a long run of digits by chance)
const ID_KEYS = new Set(['transaction_id', 'item_id', 'item_list_id']);
// item_name is a topic title, never a person's name
const ALLOWED_KEYS = new Set(['item_name', 'item_list_name']);

const EMAIL = /[^\s@]+@[^\s@]+\.[^\s@]+/;
// An Indian mobile number, with or without +91 and separators
const PHONE = /(?:\+?91[\s-]?)?[6-9](?:[\s-]?\d){9}/;
const JWT = /eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\./;

// Ids and catalogue titles are not scanned for phone numbers: a digit run
// in them is a coincidence. They are still scanned for emails and tokens.
const isPersonalValue = (key: string, value: string) =>
  EMAIL.test(value) ||
  JWT.test(value) ||
  (!ID_KEYS.has(key) && !ALLOWED_KEYS.has(key) && PHONE.test(value));

type Primitive = string | number | boolean;
export type EventValue =
  Primitive | EventValue[] | { [key: string]: EventValue };

const scrubValue = (key: string, value: EventValue): EventValue | undefined => {
  if (typeof value === 'string') {
    return isPersonalValue(key, value) ? undefined : value;
  }
  if (Array.isArray(value)) {
    return value
      .map(item => scrubValue(key, item))
      .filter((item): item is EventValue => item !== undefined);
  }
  if (typeof value === 'object') return scrubObject(value);
  return value;
};

export const scrubObject = (params: {
  [key: string]: EventValue;
}): { [key: string]: EventValue } => {
  const clean: { [key: string]: EventValue } = {};
  for (const [key, value] of Object.entries(params)) {
    if (FORBIDDEN_KEYS.test(key) && !ALLOWED_KEYS.has(key)) continue;
    const scrubbed = scrubValue(key, value);
    if (scrubbed !== undefined) clean[key] = scrubbed;
  }
  return clean;
};
