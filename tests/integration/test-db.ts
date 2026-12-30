/** The integration-test database. Every test run wipes it. */
export const TEST_DATABASE = "biztrack_test";

/** The app's own DATABASE_URL, used only to create the test database. */
export function serverUrl(): string {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("Set DATABASE_URL in .env.local");
  return url;
}

/** Same server as DATABASE_URL, but always the test database, never the real one. */
export function testDatabaseUrl(): string {
  const url = new URL(serverUrl());
  url.pathname = `/${TEST_DATABASE}`;
  return url.toString();
}
