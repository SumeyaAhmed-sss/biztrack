import { config } from "dotenv";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { Client } from "pg";

import { TEST_DATABASE, serverUrl, testDatabaseUrl } from "./test-db";

/** Fresh, migrated Postgres database once per test run (biztrack_test). */
export default async function setup() {
  config({ path: [".env.local", ".env"], quiet: true });
  await createTestDatabase();
  const client = new Client({ connectionString: testDatabaseUrl() });
  try {
    await client.connect();
  } catch (err) {
    throw new Error("Can't reach the biztrack_test database.", { cause: err });
  }
  try {
    await client.query("drop schema if exists public cascade");
    await client.query("drop schema if exists drizzle cascade");
    await client.query("create schema public");
    await migrate(drizzle(client), { migrationsFolder: "./drizzle" });
  } finally {
    await client.end();
  }
}

/** Creates biztrack_test next to the app's database the first time the tests run. */
async function createTestDatabase() {
  const server = new Client({ connectionString: serverUrl() });
  try {
    await server.connect();
  } catch (err) {
    throw new Error("Can't reach the database server in DATABASE_URL.", { cause: err });
  }
  try {
    const found = await server.query("select 1 from pg_database where datname = $1", [
      TEST_DATABASE,
    ]);
    if (found.rowCount === 0) await server.query(`create database ${TEST_DATABASE}`);
  } finally {
    await server.end();
  }
}
