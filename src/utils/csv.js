/**
 * CSV encoding (RFC 4180) with spreadsheet formula-injection protection.
 *
 * Every field is quoted. Text that a spreadsheet would treat as a formula
 * (starting with = + - @, tab or carriage return) is prefixed with a single
 * quote, as recommended by OWASP, so opening an export never executes
 * attacker-controlled formulas such as =HYPERLINK(...) from a category name.
 */
const FORMULA_START = /^[=+\-@\t\r]/;

function csvField(value, { text = false } = {}) {
  if (value === null || value === undefined) return '""';
  let s = String(value);
  if (text && FORMULA_START.test(s)) s = `'${s}`;
  return `"${s.replace(/"/g, '""')}"`;
}

function csvRow(fields) {
  return fields.join(",") + "\r\n";
}

module.exports = { csvField, csvRow };
