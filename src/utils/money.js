/**
 * Exact money handling.
 *
 * Amounts are stored and summed as INTEGER minor units (cents) in the ledger's
 * single configured currency, which must use two decimal places. Input is
 * parsed from its decimal text; it is never multiplied as a float and never
 * rounded — a value with more than two decimals is rejected, not adjusted.
 */
const MINOR_DIGITS = 2;
const MINOR_FACTOR = 100;
/** Largest single amount: 999,999,999.99 (keeps every amount far below 2^53). */
const MAX_AMOUNT_MINOR = 99_999_999_999;

const DECIMAL_PATTERN = /^(0|[1-9]\d{0,8})(?:\.(\d{1,2}))?$/;

class MoneyError extends Error {}

/**
 * Converts a JSON number or decimal string (e.g. 1234.5 or "1234.50") into
 * integer minor units. Throws MoneyError for anything inexact or out of range.
 */
function parseAmountToMinor(input) {
  let text;
  if (typeof input === "number") {
    if (!Number.isFinite(input)) throw new MoneyError("Amount must be a finite number.");
    // String(n) gives the shortest decimal that round-trips to n, e.g.
    // 0.1 + 0.2 -> "0.30000000000000004" (rejected), 10.5 -> "10.5" (accepted).
    text = String(input);
  } else if (typeof input === "string") {
    text = input.trim();
  } else {
    throw new MoneyError("Amount must be a number or a decimal string.");
  }

  if (text.startsWith("-")) throw new MoneyError("Amount must be greater than 0.");
  const match = DECIMAL_PATTERN.exec(text);
  if (!match) {
    throw new MoneyError(
      /\.\d{3,}$/.test(text) || /e-/i.test(text)
        ? `Amount must have at most ${MINOR_DIGITS} decimal places; it is never rounded.`
        : "Amount must be a positive decimal with up to 9 integer digits and 2 decimal places."
    );
  }

  const minor = Number(match[1]) * MINOR_FACTOR + Number((match[2] || "").padEnd(MINOR_DIGITS, "0"));
  if (minor <= 0) throw new MoneyError("Amount must be greater than 0.");
  if (minor > MAX_AMOUNT_MINOR) throw new MoneyError("Amount exceeds the maximum of 999999999.99.");
  return minor;
}

/** Formats integer minor units (number or bigint) as an exact decimal string. */
function formatMinor(minor) {
  const value = BigInt(minor);
  const negative = value < 0n;
  const abs = negative ? -value : value;
  const units = abs / BigInt(MINOR_FACTOR);
  const cents = (abs % BigInt(MINOR_FACTOR)).toString().padStart(MINOR_DIGITS, "0");
  return `${negative ? "-" : ""}${units}.${cents}`;
}

/**
 * Converts minor units to a JSON number in major units (API compatibility).
 * For |minor| < 2^53 the result is the double closest to the exact decimal,
 * so it prints as that decimal. Larger values are refused rather than rounded.
 */
function minorToMajorNumber(minor) {
  const value = BigInt(minor);
  if (value > BigInt(Number.MAX_SAFE_INTEGER) || value < -BigInt(Number.MAX_SAFE_INTEGER)) {
    const err = new MoneyError("Aggregate exceeds the exactly representable range.");
    err.statusCode = 500;
    throw err;
  }
  return Number(formatMinor(value));
}

/** Converts a BigInt/number aggregate from SQLite to a safe integer or throws. */
function toSafeMinor(value) {
  const big = BigInt(value ?? 0);
  if (big > BigInt(Number.MAX_SAFE_INTEGER) || big < -BigInt(Number.MAX_SAFE_INTEGER)) {
    const err = new MoneyError("Aggregate exceeds the exactly representable range.");
    err.statusCode = 500;
    throw err;
  }
  return Number(big);
}

/**
 * Legacy conversion for migrating SQLite REAL amounts. Returns integer minor
 * units only if the stored double is exactly the nearest double to a decimal
 * with at most two places; otherwise null (ambiguous — never rounded).
 */
function legacyRealToMinor(value) {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) return null;
  const minor = Math.round(value * MINOR_FACTOR);
  if (!Number.isSafeInteger(minor) || minor <= 0 || minor > MAX_AMOUNT_MINOR) return null;
  return minor / MINOR_FACTOR === value ? minor : null;
}

module.exports = {
  MINOR_DIGITS, MAX_AMOUNT_MINOR, MoneyError,
  parseAmountToMinor, formatMinor, minorToMajorNumber, toSafeMinor, legacyRealToMinor,
};
