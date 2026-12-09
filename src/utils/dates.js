/**
 * Strict calendar dates in ISO 8601 basic calendar form (YYYY-MM-DD).
 * Impossible dates such as 2023-02-29 or 2024-04-31 are rejected rather than
 * normalised to a neighbouring day.
 */
const MIN_DATE = "1900-01-01";
const MAX_DATE = "2100-12-31";
const DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;

function isLeapYear(year) {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
}

function daysInMonth(year, month) {
  return [31, isLeapYear(year) ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][month - 1];
}

function isValidCalendarDate(value) {
  if (typeof value !== "string") return false;
  const m = DATE_PATTERN.exec(value);
  if (!m) return false;
  const [year, month, day] = [Number(m[1]), Number(m[2]), Number(m[3])];
  if (month < 1 || month > 12 || day < 1 || day > daysInMonth(year, month)) return false;
  return value >= MIN_DATE && value <= MAX_DATE;
}

module.exports = { MIN_DATE, MAX_DATE, isLeapYear, daysInMonth, isValidCalendarDate };
