# Sri Sri University — NextGen ERP

Release 1: Foundation and Leave Management. A proof of concept, not production —
but the data model, domain logic and business rules are built to survive into it.

**Demo data only. Never load real employee data into this system.**

Read [`CLAUDE.md`](CLAUDE.md) before changing anything. It defines the
architecture and the guardrails; [`docs/PRD-RELEASE-1.md`](docs/PRD-RELEASE-1.md)
defines what gets built and in what order.

## Getting started

```bash
pnpm install
cp .env.example .env      # then fill in DATABASE_URL and DIRECT_URL
pnpm db:migrate
pnpm dev
```

Neon needs **both** connection strings or migrations fail confusingly:
`DATABASE_URL` points at the `-pooler` host and is used at runtime; `DIRECT_URL`
points at the direct host and is used by `prisma migrate`. Because `migrate`
never touches the pooled URL, run `pnpm db:check` after changing either — it
probes both and reports which one is wrong.

Neon scales to zero, so the first connection after an idle period pays a resume
delay of a second or two. Run `pnpm db:check` before a demo to wake it.

## Commands

| Command | What it does |
|---|---|
| `pnpm dev` | Development server on :3000 |
| `pnpm build` | Production build |
| `pnpm test` | Vitest, once |
| `pnpm test:watch` | Vitest, watching |
| `pnpm lint` | ESLint, including the module boundary rule |
| `pnpm typecheck` | `tsc --noEmit` |
| `pnpm verify:boundaries` | Asserts the boundary rule actually rejects violations |
| `pnpm verify:phase-1` | Proves the Phase 1 acceptance criteria against the real database |
| `pnpm verify:phase-2` | Proves the Phase 2 acceptance criteria against the real database |
| `pnpm verify:phase-3` | Proves the Phase 3 acceptance criteria against the real database |
| `pnpm verify:phase-4` | Proves the Phase 4 acceptance criteria against the real database |
| `pnpm verify:phase-5` | Proves the Phase 5 acceptance criteria against the real database |
| `pnpm verify:phase-6` | Proves the Phase 6 acceptance criteria against the real database |
| `pnpm db:check` | Probes both Neon endpoints and lists applied migrations |
| `pnpm db:migrate` | Create and apply a migration |
| `pnpm db:deploy` | Apply migrations (deployment) |
| `pnpm db:studio` | Prisma Studio |
| `pnpm seed` / `pnpm seed:reset` | Demo data (Phase 13) |

Run `pnpm lint`, `pnpm typecheck`, `pnpm test` and `pnpm verify:boundaries`
before calling anything done.

## Layout

```
src/
  app/                  Next.js routes and server actions — thin, no business logic
  modules/
    platform/           identity, organisation, affiliation, access, calendar,
                        approval, document, notification, audit, masterdata
    business/           employee, leave, attendance, lifecycle, recruitment, performance
  lib/                  db, config, events, result, effective-dating, masking, contracts
  components/ui/        shadcn/ui primitives
prisma/                 schema, migrations, seed
scripts/                build and verification tooling
tests/                  global test setup
docs/                   PRD, assumptions register, demo data specification
```

Each module holds `api/ domain/ application/ infrastructure/ ui/`. **`api/` is
the only folder another module may import.** `pnpm verify:boundaries` proves the
lint rule still enforces that.

## Shared utilities

| Module | Responsibility |
|---|---|
| `lib/config.ts` | The only reader of `process.env`. Validated with Zod at boot. |
| `lib/db.ts` | Prisma singleton, safe for serverless and hot reload. |
| `lib/events.ts` | Typed in-process domain event bus. A broken subscriber never fails the publisher. |
| `lib/result.ts` | `Result<T>`, `AppError`, the stable error code registry, pagination. |
| `lib/effective-dating.ts` | `resolveAsOf`, overlap validation, period closing. Do not hand-roll per module. |
| `lib/masking.ts` | The single sensitive-field serialiser. Masked by default. |
| `lib/logger.ts` | The only sanctioned `console` boundary. |
| `lib/crypto.ts` | AES-256-GCM field encryption for Aadhaar, PAN, passport, PF, ESI, UAN. |
| `lib/unit-of-work.ts` | `withTransaction` and the Prisma-error-to-`AppError` mapping. |
| `lib/password.ts` | scrypt hashing for the proof-of-concept credentials provider. |
| `lib/session.ts` | Composition root for the request Actor. Composes access + organisation. |

## Cross-module references

A module owns its tables and nothing else. A reference to another module's data
— `affiliation.person_id`, `affiliation_assignment.org_unit_id` — is a plain
UUID column with **no foreign key and no Prisma relation**. Boundary rules 2 and
3 forbid importing another module's models and forbid cross-module SQL joins,
and a Prisma relation is exactly what makes such a join easy to write by
accident. Resolve those ids through the owning module's service.

The module dependency graph must also stay **acyclic**. The lint rule enforces
that modules talk only through `api/`; it says nothing about direction, and two
modules importing each other's api would pass lint and still be a cycle.
`pnpm verify:boundaries` reads the graph from the imports themselves and fails
if one appears. Current edges:

    platform/affiliation  -> access, audit, masterdata
    platform/audit        -> access
    platform/identity     -> access, audit, masterdata
    platform/organisation -> access, affiliation, audit

`organisation -> affiliation` exists for headcount and the "cannot deactivate a
unit with staff in it" guard. It is deliberately one-way: affiliation treats
organisation ids as opaque and never imports back.

## Environments

`APP_ENV` (`local` | `demo` | `production`) is deliberately separate from
`NODE_ENV`. The Netlify demo is a production *build* but is still a demo: it
lists demo logins and holds demo data only. `NODE_ENV` says how the bundle was
compiled; `APP_ENV` says what the deployment is for.
