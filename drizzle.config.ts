import { config } from "dotenv";
import { defineConfig } from "drizzle-kit";

config({ path: [".env.local", ".env"], quiet: true });

/**
 * Neon Postgres (also used for local development).
 *   pnpm db:generate   → new SQL file in ./drizzle
 *   pnpm db:migrate    → apply to DATABASE_URL
 */
export default defineConfig({
  out: "./drizzle",
  schema: "./src/db/schema/index.ts",
  dialect: "postgresql",
  dbCredentials: { url: process.env.DATABASE_URL ?? "" },
});
