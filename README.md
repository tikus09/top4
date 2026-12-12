# top4

Top 4: pick your favorites and make ranked lists, then share your profile.
We start with LEGO sets (data from [Rebrickable](https://rebrickable.com/downloads/) CSV downloads).

## Tech stack

- [Astro](https://docs.astro.build): pages and server code
- [Svelte](https://svelte.dev): interactive components (coming in step 2)
- [Better Auth](https://www.better-auth.com): email + password accounts (coming later)
- [Cloudflare Workers + D1](https://developers.cloudflare.com/workers/): hosting and database (coming later)

## Run it locally

You need [Node.js](https://nodejs.org) installed.

```sh
npm install       # install the libraries listed in package.json
npm run dev       # start the dev server at http://localhost:4321
npm run check     # type check .astro and .svelte files (also runs on every PR)
npm run build     # build the Worker into dist/
npm run preview   # run the built site in Cloudflare's local runtime (workerd)
```

## First-time local setup

```sh
cp .dev.vars.example .dev.vars   # then put a random value in BETTER_AUTH_SECRET
npm run db:migrate:local         # create the tables in your local database
```

## Accounts (Better Auth)

- Email + password sign-up and log-in. Settings in `src/lib/auth-options.ts`, setup in `src/lib/auth.ts`.
- Pages: `/signup` and `/login` (Svelte forms in `src/components/`), and `/me` (protected account page).
- `src/middleware.ts` runs before every request and puts the logged-in user in `Astro.locals.user`
  (or `null`). Pages use it to show personal content or redirect:

  ```astro
  ---
  const { user } = Astro.locals;
  if (!user) return Astro.redirect('/login'); // protect a page
  ---
  ```

- Svelte components use the browser client in `src/lib/auth-client.ts`, never `auth.ts` (server only).
- Pages are rendered on the server per request (`output: 'server'` in `astro.config.mjs`).
- All auth requests go to `/api/auth/*` (for example `POST /api/auth/sign-up/email`).
- Passwords are stored hashed, never in plain text: native scrypt from `node:crypto`, with lighter
  settings that fit the Workers Free CPU limit (see `src/lib/password.ts`). Older hashes are
  upgraded automatically on the next successful log-in.
- If you change auth settings or add a Better Auth plugin:
  `npm run auth:generate` (updates `src/db/auth-schema.ts`), then `npm run db:generate`.

Secrets and settings:

| Name | Local | Production |
|---|---|---|
| `BETTER_AUTH_SECRET` | `.dev.vars` (never committed) | Cloudflare secret: `npx wrangler secret put BETTER_AUTH_SECRET` |
| `BETTER_AUTH_URL` | `.dev.vars` | `vars` in `wrangler.jsonc` |

## Database (Cloudflare D1 + Drizzle)

- D1 database `top4-db`, available in server code as `env.DB` (see `wrangler.jsonc`)
- Tables are defined in `src/db/schema.ts`. Use `getDb()` from `src/db/index.ts` to query.
- `GET /api/health` returns `{ ok, database, tables }` to check the Worker can reach D1.

Changing tables:

```sh
npm run db:generate         # 1. create a migration (.sql) in migrations/ from schema.ts
npm run db:migrate:local    # 2. apply it to your local database (.wrangler/)
npm run db:migrate:remote   # 3. apply it to the real database on Cloudflare
```

## Importing the set catalogue (Rebrickable)

Themes and sets come from [Rebrickable's CSV downloads](https://rebrickable.com/downloads/).
`scripts/import-rebrickable.mjs` downloads `themes.csv.gz` and `sets.csv.gz`, compares them with
the database, and writes only the differences.

```sh
npm run import:rebrickable                      # local database: compare, then apply
npm run import:rebrickable -- --dry-run         # local: only show what would change
npm run import:rebrickable -- --remote          # LIVE: only show what would change (safe)
npm run import:rebrickable -- --remote --yes    # LIVE: apply the changes
```

- **Downloads at most once a day** (Rebrickable's terms). Files are kept in `.cache/rebrickable/`
  (git-ignored) and reused for 24 hours. `--offline` never downloads.
- **Nothing is deleted.** A set that leaves Rebrickable's data gets a `removed_at` date (Top 4
  picks of it stay; search hides it). If it comes back, `removed_at` is cleared. A renamed set
  number looks like one set removed and a new one added.
- **Only building sets.** The Gear and Books themes (bags, clothing, key chains, video games,
  books…) are left out: about 8,100 of the ~28,900 rows. The list is `SKIPPED_ROOT_THEMES` at the
  top of the script; remove a theme there and run the import again to add it.
- **Daily write budget.** The free D1 plan allows 100,000 rows written per day for the whole
  site, and we keep at least 20,000 free for log-ins and sign-ups. Each new set costs about 4
  writes (the row plus 3 index entries), so the first full import (~20,800 sets, ~83,600 writes)
  takes two days. `--max-writes` (default 80,000) stops a run before the limit; run it again the
  next day to continue.
- **Safety checks.** The import refuses to write if the CSV has fewer than 10,000 sets or would
  mark more than 5% of sets as removed (a broken download, for example).

## Deploy

Live site: https://top4.top4.workers.dev

**Automatic:** every merge into `main` runs `.github/workflows/deploy.yml`, which type checks,
applies new database migrations to the real D1 database, then builds and deploys. You can also re-run it by hand: GitHub → Actions → Deploy → "Run workflow".

It uses two GitHub Actions secrets (Settings → Secrets and variables → Actions):

- `CLOUDFLARE_API_TOKEN`: custom Cloudflare token with Workers Scripts: Edit, D1: Edit,
  Account Settings: Read, limited to this account
- `CLOUDFLARE_ACCOUNT_ID`

**Manual (rarely needed):**

```sh
npx wrangler login   # once per computer: lets Wrangler use your Cloudflare account
npm run deploy       # build, then upload to Cloudflare
```

## Working rules

The full rules for people and coding agents are in [`AGENTS.md`](AGENTS.md)
(Claude Code reads them through [`CLAUDE.md`](CLAUDE.md)). In short:

- Never commit to `main`. Every change goes on its own branch and pull request.
- Never commit secrets. Secret files (`.dev.vars`, `.env*`) are listed in `.gitignore`.
