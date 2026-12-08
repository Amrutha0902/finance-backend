/**
 * Per-request context (request ID, authenticated user) propagated through
 * synchronous and asynchronous code with AsyncLocalStorage, so services can
 * attribute audit entries and log lines without threading `req` everywhere.
 */
const { AsyncLocalStorage } = require("node:async_hooks");

const storage = new AsyncLocalStorage();

function runWithContext(context, fn) {
  return storage.run(context, fn);
}

function getContext() {
  return storage.getStore() || {};
}

module.exports = { runWithContext, getContext };
