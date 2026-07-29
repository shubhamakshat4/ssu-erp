# Running this locally

Sri Sri University — NextGen ERP, Release 1. Fifteen minutes from a clone to a
working demo, plus a seeding step you start and walk away from.

> **Never load real employee data into this system.** It is a proof of concept
> and it holds invented people only. If you find a real name in it, stop and
> tell the project lead.

---

## 1. What you need installed

| | Version | Check with |
|---|---|---|
| Node.js | 20.11 or newer | `node -v` |
| pnpm | 9 or newer | `pnpm -v` — install with `npm i -g pnpm` |
| Git | any recent | `git --version` |

## 2. Clone and install

```bash
git clone https://github.com/shubhamakshat4/ssu-erp.git
cd ssu-erp
pnpm install
```

## 3. Create your `.env`

```bash
cp .env.example .env
```

Now fill in four values. **Nobody sends you a `.env` file and you never commit
one** — it is in `.gitignore` for good reason.

### 3a. Your own database (recommended)

Every intern gets their own. It is free, it takes two minutes, and it means you
cannot break anybody else's data while you are learning.

1. Sign up at <https://neon.tech> and create a project called `ssu-erp`.
2. On the project dashboard, find **two** connection strings — Neon shows a
   pooled host (`ep-xxx-pooler...`) and a direct one (`ep-xxx...`).
3. Put them in `.env`:

```env
DATABASE_URL="postgresql://…@ep-xxx-pooler.region.aws.neon.tech/ssu_erp?sslmode=require&pgbouncer=true&connect_timeout=15"
DIRECT_URL="postgresql://…@ep-xxx.region.aws.neon.tech/ssu_erp?sslmode=require"
```

Both are needed. Prisma runs migrations over the direct host and the application
runs over the pooler; with only one of them, migrations fail confusingly.

### 3b. Generate your own secrets

```bash
# AUTH_SECRET — signs session cookies
pnpm dlx auth secret

# ENCRYPTION_KEY — encrypts Aadhaar, PAN, passport, PF, ESI, UAN
node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"
```

Paste each into `.env`. They are yours; they are not shared and they are not
secret from anyone but the internet.

> **If you are given access to a shared database instead of making your own,**
> you must also be given that database's `ENCRYPTION_KEY` — the same one used
> when it was seeded. A different key does not error; it silently makes every
> encrypted identifier in that database unreadable.

## 4. Create the schema

```bash
pnpm db:deploy      # applies the migrations
pnpm db:generate    # generates the Prisma client
```

## 5. Seed the demo

```bash
pnpm seed
```

**This takes about 40 minutes. Start it and go and do something else.** It is
slow on purpose: every one of the 253 people is created through the real service
layer, so the audit entries, validations and domain events fire exactly as they
will in use. A seeder that wrote rows directly would run in seconds and prove
nothing.

Do not run builds or type-checks while it seeds if your machine has less than
8 GB of RAM — they compete for memory and the seed slows to a crawl.

When it finishes it prints the demo logins and all 36 scenarios with the names
it generated. **Keep that output** — it is your demo script.

You should see, at the end:

```
every balance reconciles against its ledger — 0 discrepancies
```

If you see anything else, say so before carrying on.

## 6. Run it

```bash
pnpm dev
```

Open <http://localhost:3000>.

The first page load takes 15–30 seconds. That is Turbopack compiling the route
and Neon waking from scale-to-zero, not the application being slow. After that
it is quick.

---

## Signing in

Password for **every** demo account: `ssu-demo-2026`

| Login | Who they are |
|---|---|
| `prof.confirmed@demo.ssu` | An ordinary employee — apply for leave, see your balance |
| `dean.mgmt@demo.ssu` | A Dean — the approvals queue, discretion, quota warnings |
| `hrhead@demo.ssu` | HR Manager — configuration, reports, the job runner |
| `hod.finance@demo.ssu` | Head of a department — scoped to their own team |
| `staff.probation@demo.ssu` | On probation — a visibly shorter leave list |
| `guest.faculty@demo.ssu` | Guest faculty — most leave types unavailable |
| `consultant@demo.ssu` | A consultant — special casual leave only |
| `admin@demo.ssu` | System administrator — roles, permissions, audit log |

Also `vc@`, `registrar@`, `dirops@`, `hrexec@` — all `@demo.ssu`.

**Start at `/demo-guide`.** It has a nine-step narrative, the login to use for
each step, and a link straight into the screen. It is the fastest way to
understand what the system does.

---

## Commands worth knowing

```bash
pnpm dev                 # the app
pnpm test                # 553 unit tests, no database needed
pnpm lint                # includes the module boundary rule
pnpm typecheck           # TypeScript, strict

pnpm verify:phase-13     # 46 checks against the seeded demo
pnpm verify:approvals    # 50 checks over the approval screens
pnpm db:studio           # browse the database
```

The `verify:*` scripts are worth reading before you read the code. Each one
proves a phase's acceptance criteria against the real database, in sentences —
they explain what the system is meant to do better than any comment.

---

## When things go wrong

**A demo left the data in a mess.** Sign in as `hrhead@demo.ssu`, go to `/jobs`,
and use **Reset demo activity**. It removes only what has happened since the
seed and rebuilds the balances — seconds, not another 40 minutes.

**You want a genuinely clean slate.** `pnpm seed:reset` drops every table,
re-runs the migrations and re-seeds. It destroys everything in that database, so
be certain it is yours.

**`pnpm dev` fails at boot with a config error.** Every environment variable is
validated on startup by `src/lib/config.ts`. The message names the variable that
is wrong. This is deliberate — a missing key that surfaces three screens later
is much worse.

**Migrations fail with a confusing pooler error.** You are missing `DIRECT_URL`,
or it points at the `-pooler` host. See step 3a.

**`git push` fails with HTTP 408 on Windows.** Not your fault, and not a size
problem:

```bash
git config http.version HTTP/1.1
```

---

## Before you write any code

Read `CLAUDE.md` in the repository root. It is short, and it is the architecture
of this system rather than a style guide — module boundaries, the person versus
affiliation distinction, and fifteen guardrails that exist because breaking them
is expensive to undo.

The two that catch people first:

- **A module is reachable only through its `api/` folder.** ESLint enforces it;
  `pnpm verify:boundaries` proves it.
- **Never hardcode a leave rule.** Entitlements, caps, notice periods and
  approval routes all come from configuration. A number in the PRD is seed data,
  not a constant.

Then read `docs/PRD-RELEASE-1.md` for what was built, and
`docs/RELEASE-1-ASSUMPTIONS.md` for the policy decisions the rules rest on.

---

## A note on the org structure

The five faculties and thirteen departments in the demo are **invented
placeholders** (ASM-22). They must be replaced with the university's real
structure before anyone shows this to leadership — nothing undermines a demo
faster than a Dean seeing a department that does not exist.
