# BizTrack

Bookkeeping for small shops: sales, expenses, stock, customer credit, suppliers and
reports, plus an admin panel for the platform.

Built with TanStack Start (React), Drizzle ORM on Neon Postgres and Better Auth. It is
hosted on Vercel and stores files in Vercel Blob.

## Requirements

- Node.js 22 or later
- pnpm (`corepack enable` installs the version this project pins)
- A Neon Postgres database

## Getting started

```bash
pnpm install
cp .env.example .env.local     # then fill in the values (see below)
pnpm db:migrate                # create the tables
pnpm db:seed                   # create the admin account (ADMIN_EMAIL / ADMIN_PASSWORD)
pnpm db:seed:demo              # optional: a demo shop with sample data
pnpm dev                       # http://localhost:3000
```

Everyone signs in at `/login`: shop owners, cashiers and the admin.

> **Note:** `.env.local` points at the production Neon database. Local changes,
> migrations and `db:seed:demo` all affect live data.

## Environment variables

| Variable                        | What it is                                                                            |
| ------------------------------- | ------------------------------------------------------------------------------------- |
| `DATABASE_URL`                  | Neon **direct** connection string (Neon console → Connect, pooling off)               |
| `BETTER_AUTH_SECRET`            | `openssl rand -base64 32`; changing it signs everyone out                             |
| `BETTER_AUTH_URL`               | The app's public address (`http://localhost:3000` locally)                            |
| `APP_ENCRYPTION_KEY`            | `openssl rand -base64 32`; encrypts the Chapa, SMTP and SMS keys kept in the database |
| `CRON_SECRET`                   | `openssl rand -hex 32`; protects `/api/cron/*`                                        |
| `BLOB_READ_WRITE_TOKEN`         | Private Vercel Blob store. Leave empty locally to keep files in `./storage`           |
| `SMTP_*`                        | Optional. Without `SMTP_HOST`, emails are printed to the console                      |
| `ADMIN_EMAIL`, `ADMIN_PASSWORD` | The admin account created by `pnpm db:seed`                                           |
| `DEMO_*`                        | Logins for the demo shop created by `pnpm db:seed:demo`                               |

`DATABASE_URL` is the only database setting. The tests use the same server but a separate
database, `biztrack_test`, which is created when missing and wiped on each run.

## Scripts

| Command             | What it does                                    |
| ------------------- | ----------------------------------------------- |
| `pnpm dev`          | Start the dev server on port 3000               |
| `pnpm build`        | Production build                                |
| `pnpm preview`      | Build, then run the production server locally   |
| `pnpm check`        | Format, lint and type-check                     |
| `pnpm test`         | Unit and integration tests (in `biztrack_test`) |
| `pnpm db:generate`  | Write a migration after editing `src/db/schema` |
| `pnpm db:migrate`   | Apply pending migrations                        |
| `pnpm db:seed`      | Create or update the admin account              |
| `pnpm db:seed:demo` | Rebuild the demo shop (replaces its data)       |

## Project layout

```
src/
  routes/        pages and API endpoints (file-based routing)
  components/    UI; components/ui holds the shadcn primitives
  server/        server functions (*.functions.ts), input schemas, services/
  domain/        pure business rules (money, profit, credit, reports)
  db/schema/     Drizzle tables
drizzle/         SQL migrations
scripts/         seed scripts
tests/           integration tests
```

## Changing the database

1. Edit `src/db/schema/*.ts`.
2. Run `pnpm db:generate` to write a migration into `drizzle/`.
3. Run `pnpm db:migrate`, **before** deploying code that needs the change.

## Deploying

The Vercel project deploys from this folder:

```bash
vercel deploy --prod
```

- Functions run in Frankfurt (`fra1`). Keep the Neon database and the Blob store in the
  same region.
- The Blob store must be **private**, because receipts are confidential.
- Cron jobs are set in `vercel.json`: daily alerts and a nightly backup. The Hobby plan
  allows one run per day per job.
- Set the Chapa webhook to `https://<your-domain>/api/webhooks/chapa`.
- Vercel rejects request bodies over 4.5 MB, so receipt uploads are limited to 4 MB.
- Changes to environment variables take effect on the next deployment.

Admins create and restore backups from the admin panel. Backups are stored in Blob
under `backups/`.
