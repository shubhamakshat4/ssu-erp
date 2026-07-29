# Running this locally

Sri Sri University — NextGen ERP, Release 1. About fifteen minutes from a clone
to a working demo. The database is shared and already seeded, so there is no
seeding step to wait through.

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

Now fill it in. **Nobody sends you a `.env` file and you never commit one** — it
is in `.gitignore` for good reason.

### 3a. The shared database — you will be sent three values

Everyone on this team works against **one** database. You will be sent these
three values through the team password manager, not by chat or email:

```env
DATABASE_URL="postgresql://…@ep-xxx-pooler.region.aws.neon.tech/ssu_erp?…"
DIRECT_URL="postgresql://…@ep-xxx.region.aws.neon.tech/ssu_erp?…"
ENCRYPTION_KEY="…"
```

Both URLs are needed. Prisma runs migrations over the direct host and the
application runs over the pooler; with only one of them, migrations fail
confusingly.

`ENCRYPTION_KEY` must be **exactly** the one the shared database was seeded
with. A different key does not throw an error — it silently makes every
Aadhaar, PAN and passport in the database unreadable, and you will not notice
until you open a person record.

### 3b. Generate your own AUTH_SECRET

This one is yours alone. It signs your local session cookies and is shared with
nobody:

```bash
pnpm dlx auth secret
```

Paste it into `.env` as `AUTH_SECRET`.

## 4. Create the schema

```bash
pnpm db:deploy      # applies the migrations
pnpm db:generate    # generates the Prisma client
```

## 5. Skip the seed

The shared database is already seeded — 253 people, 36 scenarios, 911
historical leave applications. **Do not run `pnpm seed`.**

Check it is there:

```bash
pnpm verify:phase-13
```

That runs 46 checks against the shared database and should report
`46 passed, 0 failed`. If it fails, tell the project lead rather than trying to
fix the data yourself.

It is *almost* read-only: one section deliberately re-runs a monthly accrual to
prove the job recognises the seeded rows and skips them. That is the point of
the check, and it leaves a row in the job run history. Harmless, but it is why
you should not run it in a loop.

> For the record, seeding from empty takes about 40 minutes. It is slow on
> purpose — every person is created through the real service layer so audit
> entries, validations and domain events fire exactly as they will in use. Only
> whoever owns the database ever needs to do it.

## 6. Run it

```bash
pnpm dev
```

Open <http://localhost:3000>.

The first page load takes 15–30 seconds. That is Turbopack compiling the route
and Neon waking from scale-to-zero, not the application being slow. After that
it is quick.

---

## Sharing a database: what this means for you

The database is already set up and already seeded. Most of you will never run a
migration or a seed against it.

**Do not run these.** They affect everyone, immediately:

| Command | What it does to the team |
|---|---|
| `pnpm seed:reset` | Drops every table. Everyone's work disappears. |
| `prisma migrate reset` | The same thing by another name. |
| `pnpm seed` | Refuses if the demo is already there — but do not test that theory. |
| `prisma migrate dev` | Writes a new migration **and applies it to the shared database**. Coordinate first; see below. |

**Safe to run any time:** `pnpm dev`, `pnpm test`, `pnpm lint`, `pnpm typecheck`,
`pnpm db:studio`.

**Safe, but they do write:** the `pnpm verify:*` scripts. Most of them create
their own people, prove something about them and delete them again — they are
marked with a prefix like `AUIV` so anything they leave behind is recognisable.
They are safe to run against the shared database; just do not be surprised to
see a job run appear in the history.

### Changing the schema

Schema changes land on everybody the moment you apply them, so:

1. Say in the team channel that you are about to add a migration.
2. Run `pnpm db:deploy` first, so you are on the latest.
3. Create the migration, commit it, push it.
4. Tell the team to run `pnpm db:deploy`.

A migration that exists on your machine but not in the repository is the one
that will confuse somebody at nine o'clock on a Friday.

### The demo data is shared too

If you apply for leave as `prof.confirmed@demo.ssu`, everyone sees that
application. That is usually fine — it is a demo — but it means:

- Before a real demonstration, run **Reset demo activity** (`/jobs`, as
  `hrhead@demo.ssu`). It removes only what has happened since the seed and
  rebuilds balances. Seconds, not another 40 minutes.
- The 36 scenario people exist to show exact numbers — 10.5 days of casual
  leave, sick leave sitting precisely on its 30-day cap. **Do not apply for
  leave as them.** Use someone from the general population instead, or the
  scenario stops demonstrating its rule.

### Connection limits

The free Neon tier does not carry many concurrent connections. Several dev
servers plus a `db:studio` plus a seeding script will exhaust it, and the error
is an unhelpful *"Response from the Engine was empty"*. If you see that, it is
usually not your code — check who else is running something heavy.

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

**You think the database needs rebuilding.** Do not do it yourself — the
database is shared, and `pnpm seed:reset` would destroy everyone's work and cost
40 minutes to restore. Ask the project lead.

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
