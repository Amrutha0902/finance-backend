#!/usr/bin/env node
/**
 * Provision (or rotate the password of) a FinLedger administrator.
 *
 *   npm run admin:provision -- --email admin@example.com --name "Ada Admin"
 *   npm run admin:provision -- --email admin@example.com --rotate-password
 *
 * Password sources, in order of preference (never a command-line argument,
 * because arguments are visible to other users in the process list):
 *   --password-file <path> | ADMIN_PASSWORD_FILE   file containing the password
 *   --password-stdin                               read from standard input
 *   ADMIN_PASSWORD                                 environment variable
 *   interactive hidden prompt                      when run in a terminal
 *
 * Exit codes: 0 created / unchanged / rotated, 1 invalid input or error, 2 refused.
 */
require("dotenv").config({ quiet: true });
const fs = require("node:fs");
const { parseArgs } = require("node:util");

function fail(message, code = 1) {
  process.stderr.write(`admin:provision: ${message}\n`);
  process.exit(code);
}

function readHidden(prompt) {
  return new Promise((resolve, reject) => {
    const { stdin, stdout } = process;
    stdout.write(prompt);
    stdin.setRawMode(true);
    stdin.resume();
    stdin.setEncoding("utf8");
    let value = "";
    const onData = (chunk) => {
      for (const ch of chunk) {
        if (ch === "\r" || ch === "\n") {
          stdin.setRawMode(false);
          stdin.pause();
          stdin.removeListener("data", onData);
          stdout.write("\n");
          return resolve(value);
        }
        if (ch === "\u0003") {
          stdin.setRawMode(false);
          return reject(new Error("Cancelled."));
        }
        if (ch === "\u007f" || ch === "\b") value = value.slice(0, -1);
        else value += ch;
      }
    };
    stdin.on("data", onData);
  });
}

async function readStdin() {
  let data = "";
  for await (const chunk of process.stdin) data += chunk;
  return data.replace(/\r?\n$/, "");
}

async function obtainPassword(values) {
  const file = values["password-file"] || process.env.ADMIN_PASSWORD_FILE;
  if (file) return fs.readFileSync(file, "utf8").replace(/\r?\n$/, "");
  if (values["password-stdin"]) return readStdin();
  if (process.env.ADMIN_PASSWORD) return process.env.ADMIN_PASSWORD;
  if (process.stdin.isTTY) {
    const first = await readHidden("Administrator password: ");
    const second = await readHidden("Confirm password: ");
    if (first !== second) fail("Passwords do not match.");
    return first;
  }
  fail("No password source. Use --password-file, --password-stdin, ADMIN_PASSWORD or run interactively.");
}

async function main() {
  if (process.argv.some((a) => a === "--password" || a.startsWith("--password="))) {
    fail("Passwords must not be passed as command-line arguments; use --password-file, --password-stdin or a prompt.");
  }

  let values;
  try {
    ({ values } = parseArgs({
      options: {
        email: { type: "string" },
        name: { type: "string" },
        "password-file": { type: "string" },
        "password-stdin": { type: "boolean", default: false },
        "rotate-password": { type: "boolean", default: false },
        "allow-additional-admin": { type: "boolean", default: false },
      },
      strict: true,
    }));
  } catch (err) {
    fail(err.message);
  }

  const email = values.email || process.env.ADMIN_EMAIL;
  if (!email) fail("Provide --email or ADMIN_EMAIL.");
  const name = values.name || process.env.ADMIN_NAME || "Administrator";
  const password = await obtainPassword(values);

  const { initializeSchema, resetDb } = require("../src/config/database");
  const { provisionAdmin, ProvisioningError } = require("../src/services/provisioning.service");

  try {
    initializeSchema();
    const result = await provisionAdmin({
      email, name, password,
      mode: values["rotate-password"] ? "rotate" : "create",
      allowAdditional: values["allow-additional-admin"],
    });
    const messages = {
      created: "Administrator account created.",
      unchanged: "An active administrator with this e-mail already exists; nothing changed. Use --rotate-password to rotate its password.",
      rotated: `Administrator password rotated; ${result.revokedSessions} session(s) revoked.` +
        (result.status !== "active" ? " Note: the account is inactive." : ""),
    };
    process.stdout.write(`admin:provision: ${messages[result.action]} (user id ${result.userId})\n`);
  } catch (err) {
    if (err instanceof ProvisioningError) fail(err.message, err.exitCode);
    fail(`${err.name}: ${err.message}`);
  } finally {
    resetDb();
  }
}

main().catch((err) => fail(err.message));
