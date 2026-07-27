# Sri Sri University — NextGen ERP: Engineering Foundation

**Load this at the start of every session.** It defines architecture, conventions and
guardrails. The PRD says *what* to build; this says *how everything must be built*. If the
PRD conflicts with this document, this document wins — raise the conflict, don't resolve it
silently.

- Programme: NextGen University ERP
- Current phase: **Release 1 — Foundation and Leave Management (proof of concept)**
- Companions: `PRD-RELEASE-1.md`, `RELEASE-1-ASSUMPTIONS.md`, `RELEASE-1-DEMO-DATA.md`

---

## 1. What this is

A modular ERP for Sri Sri University, built one module at a time over several years.
Release 1 delivers a shared platform plus complete leave management.

This is currently a **proof of concept** intended to demonstrate every Release 1 use case.
It is not production. But it is not throwaway either — the data model, domain logic and
business rules are intended to survive into production, so build them properly. Only
infrastructure choices are provisional.

**Never load real employee data into this system.** Demo data only.

### The decision everything depends on

A **Person** is a human being. An **Affiliation** is a time-bounded relationship between a
person and the university. A person may hold several affiliations, concurrently or over
time — employee, contract staff, guest faculty, later student and alumnus.

Never make "employee" the root entity. If you are adding a column to `person` that is only
meaningful while someone is employed, it belongs on the affiliation.

---

## 2. Architecture

### 2.1 Modular monolith

One Next.js application. One PostgreSQL database. Strict module boundaries inside it.

Do not introduce microservices or separate deployments. The boundaries below preserve the
option to split later if it is ever genuinely needed.

### 2.2 Modules

**Platform modules** — shared infrastructure, used by everything, change rarely:

```
src/modules/platform/
  identity        Person, identifiers, addresses, user accounts
  organisation    Legal entity, org unit, designation, grade, cost centre, location
  affiliation     Affiliation, assignment, employment status history
  access          Roles, permissions, scoped assignment, authorisation
  calendar        Working patterns, holidays, working-day calculation
  approval        Workflows, routing, committees, delegation, decisions
  document        Upload, versioning, expiry, access control
  notification    Templates, dispatch, in-app inbox
  audit           Change capture and query
  masterdata      Reference codes, numbering schemes, bulk import
```

**Business modules** — added over time, change independently:

```
src/modules/business/
  employee        Employee master (Release 1)
  leave           Configuration, rules engine, application, balance (Release 1)
  attendance      (Release 2)
  lifecycle       (Release 3)
  recruitment     (Release 4)
  performance     (Release 5)
```

### 2.3 Boundary rules

1. A module is reachable only through its `api/` folder. Everything else is private.
2. No module imports another module's Prisma models, repositories or internal services.
3. No cross-module SQL joins. Reads of another module's data go through its service.
4. Business modules may depend on platform modules. **Platform must never depend on business.**
5. Business modules should not depend on each other. Prefer domain events. Direct calls
   require an explicit note in the PRD.
6. Published contracts are additive. Add fields; never remove, rename or repurpose.

### 2.4 Enforcement

Next.js does **not** enforce this. The lint rule is your only guard — keep it.

```js
// eslint.config.js
'import/no-restricted-paths': ['error', {
  zones: [
    { target: './src/modules/*/*/!(api)/**', from: './src/modules/*/*/!(api)/**' },
    { target: './src/modules/platform/**',   from: './src/modules/business/**' },
  ],
}]
```

If a task appears to require disabling this rule, stop and raise it.

### 2.5 Module structure

```
src/modules/business/leave/
  api/                  ← the ONLY folder other modules may import
    index.ts            barrel export
    leave.service.ts    exported service
    leave.types.ts      exported DTOs
  domain/               entities, value objects, business rules (pure, no I/O)
  application/          use cases, orchestration
  infrastructure/       repositories, Prisma access
  ui/                   React components specific to this module
```

Next.js routes under `src/app/` are thin. They call `application/` use cases and render
`ui/` components. **Put no business logic in a route file or a server action body** — server
actions delegate to use cases.

### 2.6 Domain events

In-process via a simple typed emitter in `src/lib/events`. The interface allows a durable
broker later without touching publishers.

Naming: `<module>.<entity>.<pastTenseVerb>`, e.g. `affiliation.employment.confirmed`.
Payload always carries `eventId`, `occurredAt`, `actorAffiliationId`, `version`.

Release 1 publishes: `identity.person.created`, `affiliation.employment.started`,
`affiliation.employment.confirmed`, `affiliation.assignment.changed`,
`affiliation.employment.ended`, `leave.application.approved`, `leave.balance.adjusted`.

---

## 3. Stack

Fixed. Do not substitute without raising it.

| Layer | Choice | Notes |
|---|---|---|
| Framework | Next.js 15, App Router, TypeScript strict | One deployable, UI and API together |
| Database | PostgreSQL via **Neon** | Free tier, pure Postgres, scale-to-zero with auto-resume |
| ORM | **Prisma** | Not the Neon SDK. Keeps the data layer portable. |
| Auth | **Auth.js v5**, credentials provider for POC | Swaps to university OIDC by configuration |
| Authorisation | Application code, our own permission service | Never database RLS |
| UI | Tailwind CSS + shadcn/ui | |
| Forms | React Hook Form + Zod | Zod schemas shared with server |
| Tables | TanStack Table | |
| Charts | Recharts | |
| Dates | date-fns | Never moment |
| File storage | `FileStorage` interface; Postgres `bytea` for POC | S3/R2 implementation later |
| Notifications | In-app inbox + a "sent mail" viewer screen | No real email in POC |
| Jobs | Admin-triggered buttons + Netlify Scheduled Functions | No Redis workers |
| Tests | Vitest | Leave rules require exhaustive tests |
| Package manager | pnpm | |
| Hosting | Netlify free tier | Vercel Pro is the fallback if friction |

### Neon connection — get this right first

Prisma against Neon's pooler needs both URLs or migrations fail confusingly:

```
DATABASE_URL="postgresql://user:pass@ep-xxx-pooler.region.aws.neon.tech/ssu_erp?sslmode=require&pgbouncer=true&connect_timeout=15"
DIRECT_URL="postgresql://user:pass@ep-xxx.region.aws.neon.tech/ssu_erp?sslmode=require"
```

```prisma
datasource db {
  provider  = "postgresql"
  url       = env("DATABASE_URL")
  directUrl = env("DIRECT_URL")
}
```

### Repository layout

```
ssu-erp/
  src/
    app/                  Next.js routes, layouts, server actions
      (auth)/             login
      (app)/              authenticated shell
      api/                route handlers where needed
    modules/
      platform/
      business/
    lib/                  db client, events, config, auth, utils, contracts
    components/ui/        shadcn primitives
  prisma/
    schema.prisma
    migrations/
    seed/                 scenario seeder
  docs/
    CLAUDE.md
    PRD-RELEASE-1.md
    RELEASE-1-ASSUMPTIONS.md
    RELEASE-1-DEMO-DATA.md
```

### Infrastructure abstraction

Every infrastructure dependency sits behind an interface with the implementation chosen by
config. Never import a vendor SDK outside `infrastructure/`. Never read `process.env`
outside `src/lib/config.ts`.

---

## 4. Data conventions

- Primary keys are UUID (`id`). Never expose sequential integers.
- Tables and columns `snake_case`; Prisma models `PascalCase` with `@@map`.
- Every table has `created_at`, `updated_at`, `created_by`, `updated_by`.
- **Nothing is hard-deleted.** Use `status` or `deleted_at`.
- Money `Decimal(18,2)`. Leave days `Decimal(4,1)` — half days exist.
- Date-only values are `DATE`. Timestamps are `TIMESTAMPTZ` stored UTC. Display in IST.
- Enumerations are Prisma enums or reference tables. Never free text.
- User-visible identifiers come from the numbering service, never from application code.

### Effective dating

Anything that changes over time and must resolve historically:

```
effective_from  DATE NOT NULL
effective_to    DATE NULL     -- NULL = currently in effect
```

- Rows for the same subject must not overlap.
- Closing a period sets `effective_to`. It never edits the old row's values.
- Every read takes an as-of date, defaulting to today.
- Use the shared `findAsOf(subjectId, date)` helper. Do not hand-roll per module.

### Sensitive data

Aadhaar, PAN, bank account, IFSC, passport, date of birth, compensation, medical
certificates, POSH data.

Masked by default in all responses. Unmasking requires an explicit permission and is itself
an audited event. Masking happens in one shared serialiser, not per component.

---

## 5. API and server action conventions

- Prefer server actions for mutations, route handlers for anything external.
- Every action validates input with a Zod schema from `src/lib/contracts`.
- Every action checks a permission before doing anything else.
- Return shape is always discriminated:
  ```ts
  type Result<T> = { ok: true; data: T } | { ok: false; error: AppError };
  ```
- `AppError` has `code` (stable SCREAMING_SNAKE), `message`, optional `details[]`.
- Never throw raw errors to the UI. Never return a success shape containing an error.
- Lists are paginated: `{ data, meta: { page, pageSize, total } }`. Default 25, max 200.

---

## 6. Business rules

- Rules live in `domain/` as pure functions. No I/O, no Prisma, no React.
- The UI may mirror a validation for responsiveness. **The server is authoritative.**
- **Never hardcode a policy value.** Entitlements, accrual formulas, caps, notice periods,
  approval routes and numbering all come from configuration. A number in the PRD is seed
  data, not a constant.
- Every rule taken from the Leave Policy has a test naming the clause:
  `it('excludes intervening holidays from casual leave — Policy 3.4(a)')`
  This is how HR verifies the build without reading code.

---

## 7. Jobs

No Redis, no workers. Each job is a plain exported function, callable from:
1. An admin screen button — the primary route for the POC, so year-end can be demoed live
2. A Netlify Scheduled Function, for anything that should run unattended

Every job must be **idempotent and safely re-runnable**, use one transaction per employee
rather than per run, and write a run log with counts and failures.

Release 1 jobs: `leave.annualCredit`, `leave.yearEndProcessing`, `leave.monthlyAccrual`,
`document.expiryCheck`, `affiliation.probationCheck`, `approval.slaCheck`.

---

## 8. Guardrails — never do these

1. Do not import across module boundaries except through `api/`.
2. Do not join across module tables in SQL.
3. Do not hard-delete any record.
4. Do not hardcode leave rules, entitlements, caps, approval routes or notice periods.
5. Do not check role names in logic. Check permission codes.
6. Do not compute working days or holidays outside the calendar service.
7. Do not implement approval logic inside a business module.
8. Do not bypass audit logging on a mutation.
9. Do not read `process.env` outside `src/lib/config.ts`.
10. Do not put business logic in a route file or server action body.
11. Do not change schema without a Prisma migration.
12. Do not return sensitive fields unmasked without an explicit unmask permission.
13. Do not add an employment-only field to `person`.
14. Do not use database RLS for authorisation.
15. **Do not guess a business rule.** If the PRD is ambiguous, stop and raise it. A wrong
    guess in the leave engine is found by HR months later and destroys trust in the system.

---

## 9. Definition of done

- TypeScript strict passes, no `any`
- ESLint passes including the boundary rule
- Domain logic unit tested; policy rules have clause-citing tests
- Prisma migration applies cleanly to an empty database
- Permission check on every action
- Audit entry on every mutation
- Sensitive fields masked
- Errors use the standard shape
- No secrets, no `console.log`, no commented-out code
- The PRD's acceptance criteria for that task are each demonstrably met

---

## 10. Glossary

| Term | Meaning |
|---|---|
| Person | A human being. One record, forever. |
| Affiliation | A time-bounded relationship between a person and the university. |
| Assignment | Where an affiliation sits — org unit, designation, grade. Effective-dated. |
| Cadre | Teaching or non-teaching. Drives most leave rules. |
| Employment category | Regular, contract, consultant, guest faculty, visiting professor. |
| Approving authority | The designation that approves for another, per Leave Policy 3.3. |
| HPC | High Power Committee — approves sabbatical and study leave. |
| Ledger | The append-only record of every leave credit, debit, lapse and adjustment. |
