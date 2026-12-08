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

describe("JWT issuer, audience, lifetime and rotation", () => {
  const secret = process.env.JWT_SECRET;
  const base = { role: "viewer" };
  const good = { algorithm: "HS256", subject: "u1", jwtid: "s1", issuer: "finledger-api", audience: "finledger-clients", expiresIn: 600 };

  it("issues sub, jti, iss and aud claims", () => {
    const decoded = jwt.decode(signToken({ id: "u1", role: "viewer" }, { sessionId: "sess-1" }));
    assert.equal(decoded.sub, "u1");
    assert.equal(decoded.jti, "sess-1");
    assert.equal(decoded.iss, "finledger-api");
    assert.equal(decoded.aud, "finledger-clients");
  });

  it("accepts a correctly formed token from another signer with the same secret", () => {
    assert.equal(verifyToken(jwt.sign(base, secret, good)).id, "u1");
  });

  it("rejects a token for another issuer", () => {
    assert.throws(() => verifyToken(jwt.sign(base, secret, { ...good, issuer: "evil" })), /issuer/);
  });

  it("rejects a token for another audience", () => {
    assert.throws(() => verifyToken(jwt.sign(base, secret, { ...good, audience: "other-app" })), /audience/);
  });

  it("rejects a token without a session ID (jti)", () => {
    const { jwtid, ...noJti } = good;
    assert.throws(() => verifyToken(jwt.sign(base, secret, noJti)), /claims/);
  });

  it("rejects a validly signed token claiming an excessive lifetime", () => {
    assert.throws(() => verifyToken(jwt.sign(base, secret, { ...good, expiresIn: "30d" })), /claims/);
  });

  it("rejects the 'none' algorithm", () => {
    const unsigned = jwt.sign(base, null, { ...good, algorithm: "none" });
    assert.throws(() => verifyToken(unsigned));
  });

  for (const [label, value, pattern] of [
    ["the former published example secret", "finance_super_secret_jwt_key_change_in_production", /placeholder/],
    ["a placeholder phrase", "please-change-me-before-deploying-this-app!", /placeholder/],
    ["a low-variety secret", "a".repeat(64), /variety/],
    ["a repeated short pattern", "abcdefghijk".repeat(4), /variety/],
    ["leading whitespace", " " + randomBytes(32).toString("hex"), /whitespace/],
  ]) {
    it(`refuses to start with ${label}`, () => {
      const result = loadWithEnv({ JWT_SECRET: value });
      assert.notEqual(result.status, 0);
      assert.match(result.stderr, pattern);
    });
  }

  it("refuses lifetimes above 24 hours or below 60 seconds", () => {
    for (const value of ["25h", "2d", "30s"]) {
      const result = loadWithEnv({ JWT_EXPIRES_IN: value });
      assert.notEqual(result.status, 0, value);
      assert.match(result.stderr, /between 60s and 24h/);
    }
  });

  it("refuses an invalid or identical previous secret", () => {
    assert.notEqual(loadWithEnv({ JWT_PREVIOUS_SECRET: "short" }).status, 0);
    assert.match(loadWithEnv({ JWT_PREVIOUS_SECRET: process.env.JWT_SECRET }).stderr, /must differ/);
  });

  it("refuses malformed issuer or audience settings", () => {
    assert.notEqual(loadWithEnv({ JWT_ISSUER: "a b" }).status, 0);
    assert.notEqual(loadWithEnv({ JWT_AUDIENCE: "x" }).status, 0);
  });

  it("accepts tokens signed with JWT_PREVIOUS_SECRET during rotation, but signs with the new one", () => {
    const oldSecret = randomBytes(32).toString("hex");
    const newSecret = randomBytes(32).toString("hex");
    const script = `
      const jwt = require("jsonwebtoken");
      const old = jwt.sign({ role: "viewer" }, process.env.OLD, ${JSON.stringify(good)});
      const m = require("./src/utils/jwt");
      if (m.verifyToken(old).id !== "u1") process.exit(2);
      const fresh = m.signToken({ id: "u2", role: "viewer" });
      try { jwt.verify(fresh, process.env.OLD); process.exit(3); } catch {}
      jwt.verify(fresh, process.env.JWT_SECRET);
    `;
    const result = spawnSync(process.execPath, ["-e", script], {
      cwd: process.cwd(),
      env: { ...process.env, OLD: oldSecret, JWT_SECRET: newSecret, JWT_PREVIOUS_SECRET: oldSecret },
      encoding: "utf8",
    });
    assert.equal(result.status, 0, result.stderr);
  });

  it("rejects old-secret tokens once rotation is complete", () => {
    const token = jwt.sign(base, randomBytes(32).toString("hex"), good);
    assert.throws(() => verifyToken(token), /invalid signature/);
  });
});
