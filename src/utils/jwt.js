const jwt = require("jsonwebtoken");
const { randomUUID } = require("node:crypto");

/**
 * JWT configuration is validated when this module loads, so the process cannot
 * start with a missing, short, placeholder or low-entropy signing secret.
 *
 * Token lifecycle: tokens are short-lived (≤ 24h), carry a unique `jti` that is
 * the server-side session ID, and are bound to a fixed issuer and audience.
 * Revocation is enforced against the `sessions` table by the auth middleware.
 */

const ALGORITHM = "HS256";
const MIN_LIFETIME_SECONDS = 60;
const MAX_LIFETIME_SECONDS = 24 * 60 * 60;

// Known example/placeholder secrets and common placeholder wording.
const KNOWN_WEAK_SECRETS = new Set([
  "finance_super_secret_jwt_key_change_in_production",
  "finance_dev_secret",
]);
const PLACEHOLDER_PATTERN = /change[-_ ]?(me|this|it)|change[-_ ]?in[-_ ]?prod|placeholder|example|your[-_ ]?(jwt[-_ ]?)?secret|replace[-_ ]?(me|this)|default[-_ ]?secret|^secret|password/i;

function secretProblem(name, secret) {
  if (typeof secret !== "string" || secret.length === 0) {
    return `${name} must be configured with at least 32 bytes.`;
  }
  if (secret.trim() !== secret) {
    return `${name} must not have leading or trailing whitespace.`;
  }
  if (Buffer.byteLength(secret, "utf8") < 32) {
    return `${name} must be configured with at least 32 bytes.`;
  }
  if (KNOWN_WEAK_SECRETS.has(secret) || PLACEHOLDER_PATTERN.test(secret)) {
    return `${name} looks like a placeholder or published example; generate a random secret.`;
  }
  if (new Set(secret).size < 10 || /^(.+?)\1+$/.test(secret)) {
    return `${name} has too little variety to be a random secret; generate a random secret.`;
  }
  return null;
}

function parseLifetime(raw) {
  const value = raw === undefined || raw === "" ? "1h" : raw;
  const match = /^([1-9]\d{0,5})([smhd])$/.exec(value);
  if (!match) throw new Error("Invalid JWT_EXPIRES_IN configuration.");
  const seconds = Number(match[1]) * { s: 1, m: 60, h: 3600, d: 86400 }[match[2]];
  if (seconds < MIN_LIFETIME_SECONDS || seconds > MAX_LIFETIME_SECONDS) {
    throw new Error("JWT_EXPIRES_IN must be between 60s and 24h.");
  }
  return seconds;
}

const SECRET = process.env.JWT_SECRET;
const PREVIOUS_SECRET = process.env.JWT_PREVIOUS_SECRET || null;
const ISSUER = process.env.JWT_ISSUER || "finledger-api";
const AUDIENCE = process.env.JWT_AUDIENCE || "finledger-clients";
const LIFETIME_SECONDS = parseLifetime(process.env.JWT_EXPIRES_IN);

{
  const problem = secretProblem("JWT_SECRET", SECRET);
  if (problem) throw new Error(problem);
  if (PREVIOUS_SECRET !== null) {
    const previousProblem = secretProblem("JWT_PREVIOUS_SECRET", PREVIOUS_SECRET);
    if (previousProblem) throw new Error(previousProblem);
    if (PREVIOUS_SECRET === SECRET) {
      throw new Error("JWT_PREVIOUS_SECRET must differ from JWT_SECRET.");
    }
  }
  for (const [name, value] of [["JWT_ISSUER", ISSUER], ["JWT_AUDIENCE", AUDIENCE]]) {
    if (!/^[A-Za-z0-9._:/-]{3,100}$/.test(value)) {
      throw new Error(`${name} must be 3-100 URL-safe characters.`);
    }
  }
}

const ROLES = ["admin", "analyst", "viewer"];

/**
 * Signs an access token. `payload.id` becomes the standard `sub` claim and
 * `options.sessionId` the `jti` claim (a random ID is used when omitted).
 */
function signToken(payload, { sessionId } = {}) {
  const { id, ...claims } = payload;
  const options = {
    algorithm: ALGORITHM,
    expiresIn: LIFETIME_SECONDS,
    issuer: ISSUER,
    audience: AUDIENCE,
    jwtid: sessionId || randomUUID(),
  };
  if (id !== undefined) options.subject = String(id);
  return jwt.sign(claims, SECRET, options);
}

function verifyWith(token, secret) {
  return jwt.verify(token, secret, {
    algorithms: [ALGORITHM],
    issuer: ISSUER,
    audience: AUDIENCE,
    // Rejects validly-signed tokens whose lifetime exceeds the configured maximum.
    maxAge: LIFETIME_SECONDS,
  });
}

/**
 * Verifies signature, algorithm, issuer, audience, expiry and required claims.
 * During key rotation a token signed with JWT_PREVIOUS_SECRET is still accepted.
 */
function verifyToken(token) {
  let decoded;
  try {
    decoded = verifyWith(token, SECRET);
  } catch (err) {
    if (!PREVIOUS_SECRET || err.message !== "invalid signature") throw err;
    decoded = verifyWith(token, PREVIOUS_SECRET);
  }

  if (
    !decoded ||
    typeof decoded !== "object" ||
    typeof decoded.sub !== "string" ||
    !decoded.sub.trim() ||
    typeof decoded.jti !== "string" ||
    !decoded.jti.trim() ||
    !ROLES.includes(decoded.role) ||
    !Number.isFinite(decoded.exp) ||
    !Number.isFinite(decoded.iat) ||
    // A validly signed token must not claim a longer lifetime than allowed.
    decoded.exp - decoded.iat > LIFETIME_SECONDS
  ) {
    throw new Error("Invalid token claims.");
  }

  return { ...decoded, id: decoded.sub };
}

module.exports = {
  signToken,
  verifyToken,
  tokenLifetimeSeconds: () => LIFETIME_SECONDS,
  secretProblem,
  parseLifetime,
};
