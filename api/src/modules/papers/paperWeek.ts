// Every paper changes each Wednesday at midnight, India time. The website
// counts weeks the same way (web/src/utils/paperWeek.ts).

const WEEK_MS = 7 * 24 * 60 * 60 * 1000;
// Wednesday 1 January 2025, 00:00 in India (UTC+5:30)
const FIRST_WEDNESDAY_MS = Date.UTC(2024, 11, 31, 18, 30);

// The paper week a moment falls in, counted from the first Wednesday
export const paperWeekOf = (at: Date) =>
  Math.floor((at.getTime() - FIRST_WEDNESDAY_MS) / WEEK_MS);

// When a paper week begins
export const paperWeekStart = (week: number) =>
  new Date(FIRST_WEDNESDAY_MS + week * WEEK_MS);
