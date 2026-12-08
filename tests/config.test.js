const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const { loadConfig, ConfigError } = require("../src/config/env");

const prod = (extra = {}) => ({ NODE_ENV: "production", DB_PATH: "/data/finledger.db", TRUST_PROXY: "1", ...extra });

describe("runtime configuration validation", () => {
  it("applies safe defaults in development", () => {
    const c = loadConfig({});
    assert.equal(c.nodeEnv, "development");
    assert.equal(c.trustProxy, false);
    assert.equal(c.bcryptCost, 12);
    assert.equal(c.jsonBodyLimit, "32kb");
    assert.equal(c.currency, "USD");
  });

  it("rejects unknown NODE_ENV values", () => {
    assert.throws(() => loadConfig({ NODE_ENV: "prod" }), ConfigError);
  });

  it("rejects TRUST_PROXY=true because it trusts spoofed X-Forwarded-For", () => {
    assert.throws(() => loadConfig({ TRUST_PROXY: "true" }), /spoofable/);
  });

  it("accepts hop counts and explicit proxy address lists", () => {
    assert.equal(loadConfig({ TRUST_PROXY: "1" }).trustProxy, 1);
    assert.deepEqual(loadConfig({ TRUST_PROXY: "loopback, 10.0.0.0/8" }).trustProxy, ["loopback", "10.0.0.0/8"]);
  });

  it("rejects malformed proxy entries and out-of-range hop counts", () => {
    assert.throws(() => loadConfig({ TRUST_PROXY: "10.0.0.0/33" }), ConfigError);
    assert.throws(() => loadConfig({ TRUST_PROXY: "not-an-ip" }), ConfigError);
    assert.throws(() => loadConfig({ TRUST_PROXY: "0" }), ConfigError);
  });

  it("fails closed in production without an explicit DB_PATH", () => {
    assert.throws(() => loadConfig(prod({ DB_PATH: "" })), /DB_PATH/);
  });

  it("refuses an in-memory database in production", () => {
    assert.throws(() => loadConfig(prod({ DB_PATH: ":memory:" })), /in-memory/);
  });

  it("requires TRUST_PROXY to be explicit in production", () => {
    const env = prod();
    delete env.TRUST_PROXY;
    assert.throws(() => loadConfig(env), /TRUST_PROXY/);
  });

  it("requires bcrypt cost 12 or more in production", () => {
    assert.throws(() => loadConfig(prod({ BCRYPT_COST: "10" })), /BCRYPT_COST/);
    assert.equal(loadConfig(prod({ BCRYPT_COST: "13" })).bcryptCost, 13);
  });

  it("validates numeric settings, body limits and currency", () => {
    assert.throws(() => loadConfig({ PORT: "abc" }), ConfigError);
    assert.throws(() => loadConfig({ PORT: "70000" }), ConfigError);
    assert.throws(() => loadConfig({ JSON_BODY_LIMIT: "50mb" }), ConfigError);
    assert.throws(() => loadConfig({ JSON_BODY_LIMIT: "2048kb" }), ConfigError);
    assert.throws(() => loadConfig({ LEDGER_CURRENCY: "usd" }), ConfigError);
    assert.throws(() => loadConfig({ API_DOCS_ENABLED: "yes" }), ConfigError);
    assert.throws(() => loadConfig({ LOG_LEVEL: "verbose" }), ConfigError);
  });

  it("returns an immutable configuration object", () => {
    const c = loadConfig({});
    assert.throws(() => { "use strict"; c.port = 1; }, TypeError);
  });
});
