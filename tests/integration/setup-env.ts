// Point the app at the test database and in-memory files before any test runs.
import { config } from "dotenv";

import { chapaHttp } from "#/server/chapa";
import { setFileStore } from "#/server/files";
import { textbeeHttp } from "#/server/textbee";

import { memoryStore } from "./memory-store";
import { testDatabaseUrl } from "./test-db";

config({ path: [".env.local", ".env"], quiet: true });
// always the test database, whatever .env.local says
process.env.DATABASE_URL = testDatabaseUrl();
process.env.CRON_SECRET = "test-cron-secret-123456";
process.env.BETTER_AUTH_SECRET ??= "test-secret-test-secret-test-secret-123";
process.env.APP_ENCRYPTION_KEY ??= Buffer.alloc(32, 7).toString("base64");

setFileStore(memoryStore());

// Never call the real services: tests that need them install a fake.
chapaHttp.fetch = () => Promise.reject(new Error("Chapa is not faked in this test"));
textbeeHttp.fetch = () => Promise.reject(new Error("textbee is not faked in this test"));
