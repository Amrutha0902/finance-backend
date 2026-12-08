const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const { randomBytes } = require("node:crypto");
const jwt = require("jsonwebtoken");

process.env.JWT_SECRET = randomBytes(32).toString("hex");
process.env.JWT_EXPIRES_IN = "24h";

const { signToken, verifyToken } = require("../src/utils/jwt");

const payload = {
  id: "test-user",
  role: "viewer",
};

function loadWithEnv(overrides) {
  return spawnSync(
    process.execPath,
    ["-e", "require('./src/utils/jwt')"],
    {
      cwd: process.cwd(),
      env: { ...process.env, ...overrides },
      encoding: "utf8",
    }
  );
}

describe("JWT security configuration", () => {
  it("rejects missing secrets", () => {
    const result = loadWithEnv({ JWT_SECRET: "" });
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /JWT_SECRET/);
  });

  it("rejects short secrets", () => {
    const result = loadWithEnv({ JWT_SECRET: "weak" });
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /JWT_SECRET/);
  });

  it("rejects invalid expiry configuration", () => {
    const result = loadWithEnv({
      JWT_EXPIRES_IN: "invalid",
    });
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /JWT_EXPIRES_IN/);
  });

  it("accepts valid configuration", () => {
    const result = loadWithEnv({});
    assert.strictEqual(result.status, 0);
  });

  it("signs and verifies a valid token", () => {
    const decoded = verifyToken(signToken(payload));
    assert.strictEqual(decoded.id, payload.id);
    assert.strictEqual(decoded.role, payload.role);
    assert.ok(decoded.exp > decoded.iat);
  });

  it("uses HS256 signing", () => {
    const decoded = jwt.decode(signToken(payload), {
      complete: true,
    });
    assert.strictEqual(decoded.header.alg, "HS256");
  });

  it("rejects tokens signed with another secret", () => {
    const token = jwt.sign(
      payload,
      randomBytes(32).toString("hex"),
      { expiresIn: "1h" }
    );
    assert.throws(() => verifyToken(token));
  });

  it("rejects alternate signing algorithms", () => {
    const token = jwt.sign(payload, process.env.JWT_SECRET, {
      algorithm: "HS384",
      expiresIn: "1h",
    });
    assert.throws(() => verifyToken(token));
  });

  it("rejects expired tokens", () => {
    const token = jwt.sign(payload, process.env.JWT_SECRET, {
      expiresIn: -1,
    });
    assert.throws(() => verifyToken(token));
  });

  it("rejects malformed tokens", () => {
    assert.throws(() => verifyToken("invalid-token"));
  });

  it("rejects missing user identity", () => {
    const token = signToken({ role: "viewer" });
    assert.throws(() => verifyToken(token));
  });

  it("rejects invalid roles", () => {
    const token = signToken({
      id: "test-user",
      role: "unknown",
    });
    assert.throws(() => verifyToken(token));
  });

  it("rejects tokens without expiration", () => {
    const token = jwt.sign(payload, process.env.JWT_SECRET);
    assert.throws(() => verifyToken(token));
  });
});
