const { describe, it, beforeEach } = require("node:test");
const assert = require("node:assert/strict");
const request = require("supertest");
const express = require("express");

const { setupTestDb, createTestUser, loginAs } = require("./helpers");
const { getDb } = require("../src/config/database");
const app = require("../src/app");
const { can } = require("../src/middlewares/authorize.middleware");
const { globalErrorHandler } = require("../src/middlewares/error.middleware");

let token, user;
beforeEach(async () => {
  setupTestDb();
  user = createTestUser(getDb(), { email: "viewer@test.com", role: "viewer" });
  token = await loginAs(app, "viewer@test.com");
});

describe("authenticate edge cases", () => {
  it("reports an expired token distinctly", async (t) => {
    const realNow = Date.now();
    t.mock.method(Date, "now", () => realNow + 365 * 24 * 3600 * 1000);
    const res = await request(app).get("/api/records").set("Authorization", `Bearer ${token}`);
    assert.equal(res.statusCode, 401);
    assert.match(res.body.message, /expired/i);
  });

  it("refuses an account deactivated directly in the database even with a live session", async () => {
    getDb().prepare("UPDATE users SET status = 'inactive' WHERE id = ?").run(user.id);
    const res = await request(app).get("/api/records").set("Authorization", `Bearer ${token}`);
    assert.equal(res.statusCode, 403);
    assert.match(res.body.message, /inactive/i);
  });
});

describe("can()", () => {
  it("fails fast at startup for an unknown permission", () => {
    assert.throws(() => can("NOT_A_PERMISSION"), /Unknown permission/);
  });

  it("returns 401 when used without authentication", async () => {
    const mini = express();
    mini.get("/x", can("READ_RECORDS"), (req, res) => res.send("ok"));
    const res = await request(mini).get("/x");
    assert.equal(res.statusCode, 401);
  });
});

describe("global error handler edge cases", () => {
  it("destroys the connection when an error happens after the response started", async () => {
    const mini = express();
    mini.get("/x", (req, res, next) => {
      res.writeHead(200, { "Content-Type": "text/plain" });
      res.write("partial");
      next(new Error("boom mid-stream"));
    });
    mini.use(globalErrorHandler);
    await assert.rejects(request(mini).get("/x"));
  });

  it("answers other body-parser client errors without internals", async () => {
    const res = await request(app)
      .post("/api/auth/login")
      .set("Content-Type", "application/json; charset=klingon")
      .send('{"email":"a@b.c"}');
    assert.equal(res.statusCode, 415);
    assert.equal(res.body.message, "Request body could not be processed.");
  });
});
