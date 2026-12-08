#!/usr/bin/env node
/**
 * Seeds demo accounts and sample financial records for local development.
 * Refuses to run with NODE_ENV=production. Requires DEMO_PASSWORD (which must
 * satisfy the password policy); the password is never printed.
 *
 *   $env:DEMO_PASSWORD = "<your choice>"; npm run seed:demo      # PowerShell
 */
require("dotenv").config({ quiet: true });

async function main() {
  const { getConfig } = require("../src/config/env");
  if (getConfig().isProduction) {
    process.stderr.write("seed:demo: refusing to seed demo data when NODE_ENV=production.\n");
    process.exit(2);
  }
  if (!process.env.DEMO_PASSWORD) {
    process.stderr.write("seed:demo: set DEMO_PASSWORD to the password the demo accounts should use.\n");
    process.exit(1);
  }

  const { initializeSchema, resetDb } = require("../src/config/database");
  const { seedDemoData, DEMO_USERS } = require("../src/db/demoSeed");
  try {
    initializeSchema();
    const { usersCreated, recordsCreated } = await seedDemoData({ password: process.env.DEMO_PASSWORD });
    process.stdout.write(
      `seed:demo: ${usersCreated} demo account(s) and ${recordsCreated} sample record(s) created ` +
        `(existing ones were left unchanged).\nDemo accounts: ${DEMO_USERS.map((u) => `${u.email} (${u.role})`).join(", ")}\n` +
        "Their password is the DEMO_PASSWORD you supplied.\n"
    );
  } catch (err) {
    process.stderr.write(`seed:demo: ${err.message}\n`);
    process.exitCode = 1;
  } finally {
    resetDb();
  }
}

main();
