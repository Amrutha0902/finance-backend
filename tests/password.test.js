const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
require("./helpers");
const bcrypt = require("bcryptjs");
const {
  passwordPolicyIssues, hashPassword, verifyPassword, needsRehash, burnPasswordCheck,
} = require("../src/utils/password");

describe("password policy", () => {
  it("accepts a long, varied password", () => {
    assert.deepEqual(passwordPolicyIssues("Ledger-Ready-2026"), []);
  });

  it("requires at least 12 characters", () => {
    assert.match(passwordPolicyIssues("Short-1a")[0], /at least 12/);
  });

  it("counts Unicode characters, not UTF-16 code units", () => {
    // 11 emoji are 22 UTF-16 code units but only 11 characters.
    assert.ok(passwordPolicyIssues("😀😁😂🤣😃😄😅😆😉😊😋").some((i) => /at least 12/.test(i)));
  });

  it("rejects passwords longer than bcrypt's 72-byte limit instead of truncating", () => {
    const issues = passwordPolicyIssues("A1-" + "x".repeat(70));
    assert.ok(issues.some((i) => /72 bytes/.test(i)));
    // Multi-byte characters count by bytes: 25 x 3-byte characters = 75 bytes.
    assert.ok(passwordPolicyIssues("€".repeat(25)).some((i) => /72 bytes/.test(i)));
  });

  it("rejects common and formerly published demo passwords", () => {
    assert.ok(passwordPolicyIssues("Password1234").some((i) => /too common/.test(i)));
    assert.ok(passwordPolicyIssues("administrator").some((i) => /too common/.test(i)));
  });

  it("rejects low-variety passwords", () => {
    assert.ok(passwordPolicyIssues("aaaaaaaabbbb").some((i) => /different characters/.test(i)));
  });

  it("rejects passwords containing the e-mail local part or the name", () => {
    assert.ok(passwordPolicyIssues("jordan.smith-2026!", { email: "jordan.smith@corp.test" }).some((i) => /e-mail/.test(i)));
    assert.ok(passwordPolicyIssues("my-name-is-Riley-99", { name: "Riley" }).some((i) => /name/.test(i)));
  });

  it("rejects control characters and non-strings", () => {
    assert.ok(passwordPolicyIssues("abcdefgh\u0000ijkl").some((i) => /control/.test(i)));
    assert.deepEqual(passwordPolicyIssues(12345), ["Password must be a string."]);
  });
});

describe("password hashing", () => {
  it("hashes asynchronously with the configured cost and verifies", async () => {
    const hash = await hashPassword("Ledger-Ready-2026");
    assert.equal(bcrypt.getRounds(hash), 10);
    assert.equal(await verifyPassword("Ledger-Ready-2026", hash), true);
    assert.equal(await verifyPassword("ledger-ready-2026", hash), false);
  });

  it("treats malformed hashes and non-string input as a failed match", async () => {
    assert.equal(await verifyPassword("x", "not-a-hash"), false);
    assert.equal(await verifyPassword(undefined, "$2a$10$abc"), false);
  });

  it("flags hashes below the configured work factor for upgrade", () => {
    assert.equal(needsRehash(bcrypt.hashSync("x", 4)), true);
    assert.equal(needsRehash(bcrypt.hashSync("x", 10)), false);
    assert.equal(needsRehash("garbage"), false);
  });

  it("burns a comparison for unknown accounts and always fails", async () => {
    assert.equal(await burnPasswordCheck("anything"), false);
    assert.equal(await burnPasswordCheck(undefined), false);
  });
});
