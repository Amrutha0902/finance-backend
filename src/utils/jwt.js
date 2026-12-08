const jwt = require("jsonwebtoken");

const SECRET = process.env.JWT_SECRET;
const EXPIRES_IN = process.env.JWT_EXPIRES_IN || "24h";

if (
  typeof SECRET !== "string" ||
  SECRET.trim() !== SECRET ||
  Buffer.byteLength(SECRET, "utf8") < 32
) {
  throw new Error(
    "JWT_SECRET must be configured with at least 32 bytes."
  );
}

if (!/^[1-9]\d{0,5}[smhd]$/.test(EXPIRES_IN)) {
  throw new Error("Invalid JWT_EXPIRES_IN configuration.");
}

const ALGORITHM = "HS256";

function signToken(payload) {
  return jwt.sign(payload, SECRET, {
    algorithm: ALGORITHM,
    expiresIn: EXPIRES_IN,
  });
}

function verifyToken(token) {
  const decoded = jwt.verify(token, SECRET, {
    algorithms: [ALGORITHM],
  });

  if (
    !decoded ||
    typeof decoded !== "object" ||
    typeof decoded.id !== "string" ||
    !decoded.id.trim() ||
    !["admin", "analyst", "viewer"].includes(decoded.role) ||
    !Number.isFinite(decoded.exp)
  ) {
    throw new Error("Invalid token claims.");
  }

  return decoded;
}

module.exports = { signToken, verifyToken };
