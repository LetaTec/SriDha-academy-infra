// Dates on a document are shown in India Standard Time (UTC+05:30, no
// daylight saving), spelled with fixed English month names so the output
// never depends on the server's locale or ICU data.

const IST_OFFSET_MS = (5 * 60 + 30) * 60 * 1000;
const MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

const istParts = (iso: string) => {
  const date = new Date(new Date(iso).getTime() + IST_OFFSET_MS);
  if (Number.isNaN(date.getTime())) {
    throw new RangeError(`Not a timestamp: ${iso}`);
  }
  return {
    day: date.getUTCDate(),
    month: MONTHS[date.getUTCMonth()],
    year: date.getUTCFullYear(),
    hour: String(date.getUTCHours()).padStart(2, '0'),
    minute: String(date.getUTCMinutes()).padStart(2, '0'),
  };
};

// 20 November 2026
export const formatIstDate = (iso: string): string => {
  const p = istParts(iso);
  return `${p.day} ${p.month} ${p.year}`;
};

// 20 November 2026, 10:30 IST
export const formatIstDateTime = (iso: string): string => {
  const p = istParts(iso);
  return `${p.day} ${p.month} ${p.year}, ${p.hour}:${p.minute} IST`;
};
