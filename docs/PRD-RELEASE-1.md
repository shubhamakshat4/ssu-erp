# PRD — Release 1: Foundation and Leave Management

**Read `CLAUDE.md` first.** This document says what to build. That one says how.
All policy values here follow `RELEASE-1-ASSUMPTIONS.md` and are **seed data, not constants**.

**How to work through this document.** Build phases in order. Each phase is a working
session. Do not start a phase until the previous one's acceptance criteria pass. Phases 1–7
are the platform; 8–12 are leave; 13–14 are demo readiness.

---

## Scope

**In:** Person and affiliation model, organisation structure, roles and permissions,
calendar, approval engine, documents, notifications, audit, core employee master, complete
leave management, reports, demo data, admin job runner.

**Out:** Attendance and biometrics, payroll output, recruitment, onboarding workflow,
performance, separation, full employee profile, AI features, SMS, e-signature, real email.

**Deferred within leave:** Compensatory off is fully configured and consumable, but credit
is earned from attendance in Release 2. For the POC, comp-off balances are seeded and
adjustable by HR manually.

---

# Phase 0 — Project setup

Initialise Next.js 15 with TypeScript strict, App Router, Tailwind, shadcn/ui, Prisma,
Auth.js v5, Vitest, ESLint with the boundary rule from `CLAUDE.md` §2.4.

Create the folder structure from `CLAUDE.md` §3. Create empty module folders with `api/`,
`domain/`, `application/`, `infrastructure/`, `ui/`.

Build these shared utilities in `src/lib`:
- `db.ts` — Prisma singleton, safe for serverless
- `config.ts` — the **only** place reading `process.env`, validated with Zod at boot
- `events.ts` — typed in-process emitter
- `result.ts` — `Result<T>`, `AppError`, error code registry
- `effective-dating.ts` — `findAsOf`, overlap validation
- `masking.ts` — the single sensitive-field serialiser

**Acceptance:** `pnpm dev` runs, `pnpm test` runs, `pnpm lint` passes, a deliberate
cross-module import fails lint, Prisma connects to Neon and an empty migration applies.

---

# Phase 1 — Identity and Affiliation

The foundation. Everything resolves against this.

### Data model

**`person`** — one row per human being, ever.
`id, university_id (unique), title, first_name, middle_name, last_name, preferred_name,
date_of_birth, gender, blood_group, nationality, personal_email, personal_mobile,
photo_document_id, status (ACTIVE|INACTIVE|DECEASED)`

**`person_identifier`** — `id, person_id, type (AADHAAR|PAN|PASSPORT|PF|ESI|UAN),
value_encrypted, is_verified, verified_at, verified_by`

**`person_address`** — `id, person_id, type (PERMANENT|CURRENT), line1, line2, city,
district, state, pincode, country, effective_from, effective_to`

**`affiliation`** — `id, person_id, type (EMPLOYMENT|CONTRACT|GUEST_ENGAGEMENT),
employee_number (unique where present), employment_category (REGULAR|CONTRACT|CONSULTANT|
GUEST_FACULTY|VISITING_PROFESSOR|PROFESSOR_OF_PRACTICE|HONORARY|COLLABORATOR),
cadre (TEACHING|NON_TEACHING), start_date, end_date,
status (ACTIVE|ON_NOTICE|SEPARATED|SUSPENDED), is_primary, legal_entity_id`

**`affiliation_assignment`** — effective-dated. `id, affiliation_id, org_unit_id,
designation_id, grade_id, cost_center_id, location_id, reports_to_affiliation_id,
assignment_type (PRIMARY|ADDITIONAL_CHARGE|DEPUTATION), effective_from, effective_to,
change_reason (JOINING|TRANSFER|PROMOTION|REDESIGNATION|DEPUTATION|ADDITIONAL_CHARGE|
REORGANISATION)`

**`employment_status_history`** — effective-dated. `id, affiliation_id,
status (PROBATION|CONFIRMED|PROBATION_EXTENDED|NOTICE_PERIOD|SEPARATED|SUSPENDED),
effective_from, effective_to, remarks`

### Rules

- A person may hold multiple concurrent affiliations. Exactly one is `is_primary`.
- Transfers, promotions and additional charge create **new assignment rows**. Never update
  an existing row's org unit or designation.
- Assignment rows for one affiliation of the same `assignment_type` must not overlap.
- Category change (contract → regular) closes the current affiliation's category period and
  opens a new one **on the same person**. Never create a second person.
- Employment status drives leave eligibility. `resolveStatusAsOf(affiliationId, date)` is
  the only way to read it.

### Exported service (`api/`)

```ts
getPerson(id), findPersonByUniversityId(uid), createPerson(input)
getAffiliation(id), getActiveAffiliationsForPerson(personId)
resolveAssignmentAsOf(affiliationId, date)
resolveStatusAsOf(affiliationId, date)
getReportingChain(affiliationId, asOf)
```

### Screens

- Person search and list, with filters for cadre, category, department, status
- Person detail: profile, affiliations timeline, assignment history, status history
- Create person + first affiliation (wizard)
- Add/close affiliation; add assignment (transfer, promotion, additional charge)

### Acceptance

- A person with two concurrent affiliations displays both correctly
- Transferring someone preserves the previous assignment with a closed `effective_to`
- `resolveAssignmentAsOf` with a past date returns the historical department
- Converting contract to regular produces one person, two category periods
- Overlapping assignments of the same type are rejected

---

# Phase 2 — Organisation

### Data model

**`legal_entity`** — `id, code, name, registered_name, address, pan, tan, gstin,
pf_establishment_code, esi_code, status`

**`org_unit`** — `id, legal_entity_id, parent_id, code, name, short_name,
type (UNIVERSITY|CAMPUS|SCHOOL|DEPARTMENT|SUB_DEPARTMENT|SECTION), cost_center_id, status`

**`org_unit_history`** — `id, org_unit_id, name, parent_id, head_affiliation_id,
effective_from, effective_to, change_reason`

**`designation`** — `id, code, name, cadre, grade_id, is_academic,
approving_authority_designation_id, sort_order, status`

**`grade`** — `id, code, name, level, pay_scale_reference, status`

**`cost_center`** — `id, legal_entity_id, code, name, status`

**`location`** — `id, code, name, type (CAMPUS|BUILDING|FLOOR|OFFICE), parent_id, address,
latitude, longitude, geofence_radius_m, status`

### Rules

- The hierarchy is arbitrary depth. Cycles must be rejected.
- A unit cannot be deactivated while it has active assignments or active children.
- `approving_authority_designation_id` encodes Leave Policy §3.3 and is the primary input to
  approval routing.

### Exported service

```ts
getOrgTree(asOf), getOrgUnit(id), getOrgUnitAsOf(id, date)
getDescendantUnitIds(id)      // for org-scoped visibility
getAncestorUnitIds(id)         // for approval escalation
getDesignation(id), getApprovingAuthorityDesignation(designationId)
getUnitHead(orgUnitId, asOf)
```

### Screens

- Org tree — expandable, drag to reparent, showing headcount per node
- Create/edit unit, designation, grade, cost centre, location
- Designation master with the approving-authority column visible and editable

### Acceptance

- Tree renders to arbitrary depth and reparenting records history
- A report as of last year shows the old department name after a rename
- Cyclic parent assignment is rejected
- Deactivating a unit with active staff is blocked with a clear message

---

# Phase 3 — Access control and authentication

### Data model

**`permission`** — `id, code (module.resource.action), module, resource, action, description`

**`role`** — `id, code, name, description, is_system, status`
**`role_permission`** — `role_id, permission_id`

**`user_account`** — `id, person_id, username, official_email, auth_provider,
external_subject_id, password_hash (POC only), status, mfa_enabled, last_login_at`

**`user_role_assignment`** — `id, user_account_id, role_id,
scope_type (GLOBAL|LEGAL_ENTITY|ORG_UNIT|SELF), scope_id, valid_from, valid_to`

### Rules

- Authorisation is answered by one function:
  `can(userId, permissionCode, context?) → boolean`
- Org scoping is applied **in the query**, never by filtering results after fetching. A user
  with `ORG_UNIT` scope sees that unit and all descendants.
- Never branch on role name. Always on permission code.
- Sensitive fields masked unless the caller holds `<module>.<resource>.unmask`. Each unmask
  is an audit event.

### Roles to seed

`SYSTEM_ADMIN`, `HR_MANAGER`, `HR_EXECUTIVE`, `VICE_CHANCELLOR`, `REGISTRAR`,
`DIRECTOR_OPERATIONS`, `DEAN`, `HOD`, `EMPLOYEE`, `COMMITTEE_MEMBER`, `FINANCE`,
`COMPLIANCE_OFFICER`

### Screens

- Login (Auth.js credentials); in development show the demo account list
- Role list, role editor with a permission matrix grid
- User accounts with scoped role assignment
- "View as" for administrators to inspect another user's effective permissions

### Acceptance

- A HOD-scoped user querying people returns only their unit and descendants
- The same user hitting another unit's record by direct URL gets 403
- An employee sees only their own leave
- Aadhaar and bank fields are masked for `HR_EXECUTIVE`, unmasked for `HR_MANAGER`
- Each unmask produces an audit row

---

# Phase 4 — Calendar

### Data model

**`calendar`** — `id, name, legal_entity_id, location_id, org_unit_id, year, is_default, status`

**`calendar_working_pattern`** — `id, calendar_id, day_of_week (0–6), is_working,
is_half_day, week_of_month (NULL = every week)`

**`holiday`** — `id, calendar_id, date, name, type (NATIONAL|FESTIVAL|DECLARED|RESTRICTED),
is_optional`

**`declared_vacation`** — `id, calendar_id, name, start_date, end_date, applies_to_cadre`

### Rules

- Resolution order for an affiliation: org unit calendar → location calendar → entity default.
- Default pattern per ASM-02: Mon–Sat working, Sunday off, 2nd and 4th Saturday off.
- `week_of_month` supports alternate Saturdays.

### Exported service

```ts
resolveCalendar(affiliationId, date)
isWorkingDay(affiliationId, date)
countWorkingDays(affiliationId, from, to)
getHolidaysBetween(affiliationId, from, to)
countCalendarDays(from, to)
isInDeclaredVacation(affiliationId, date)
```

**Nothing anywhere else may compute working days.** Leave depends entirely on this.

### Screens

- Calendar setup with a working-pattern grid
- Holiday list per calendar per year, with bulk add and copy-from-previous-year
- Declared vacation period configuration

### Acceptance

- `countWorkingDays` excludes Sundays and 2nd/4th Saturdays correctly across a month boundary
- Department-level override resolves ahead of the campus calendar
- A leave period spanning a holiday returns the correct holiday list

---

# Phase 5 — Documents, notifications, audit

### Documents

**`document`** — `id, owner_type, owner_id, category, file_name, storage_key, content (bytea
for POC), mime_type, size_bytes, checksum, version, supersedes_document_id, uploaded_by,
uploaded_at, valid_from, expires_on, is_confidential, restricted_to_role_ids, status`

Behind a `FileStorage` interface. Postgres implementation for POC; the interface must make
an S3 implementation a drop-in.

Re-uploading the same category creates a new version linked via `supersedes_document_id`.
Old versions remain readable.

### Notifications

**`notification_template`** — `id, code, channel, locale, subject_template, body_template, status`
**`notification`** — `id, recipient_person_id, template_code, channel, payload, entity_type,
entity_id, status (QUEUED|SENT|FAILED|READ), queued_at, sent_at, read_at`

For the POC there is no real email. Two surfaces:
1. **In-app inbox** — bell icon, unread count, list, mark read
2. **Sent mail viewer** — an admin screen rendering what *would* have been emailed, so a
   demo can show the notification without a real inbox

Dispatch never fails the business transaction that triggered it.

### Audit

**`audit_log`** — append only. `id, occurred_at, actor_user_id, actor_affiliation_id,
entity_type, entity_id, action (CREATE|UPDATE|DELETE|APPROVE|REJECT|VIEW_SENSITIVE|EXPORT|
LOGIN), changed_fields (jsonb: {field:{old,new}}), ip_address, user_agent, request_id`

Implement as **Prisma middleware** so it is not possible to mutate an audited table without
producing an audit row.

### Screens

- Document upload with category, expiry, confidentiality
- Document list per person with version history
- Notification bell and inbox
- Sent mail viewer (admin)
- Audit log viewer with filters on entity, actor, date, action; and an entity timeline view

### Acceptance

- Uploading a replacement produces version 2 with version 1 still readable
- A confidential document is invisible to a role not listed
- Every mutation in Phases 1–4 produces an audit row with correct before and after values
- The audit viewer can show one leave application's complete history

---

# Phase 6 — Approval engine

The most reusable thing in Release 1. Build it properly; every module will use it.

### Data model

**`approval_workflow`** — `id, code, name, module, entity_type, version, status`

**`approval_workflow_step`** — `id, workflow_id, sequence, name,
approver_resolution (DESIGNATION_AUTHORITY|SPECIFIC_DESIGNATION|ORG_UNIT_HEAD|ROLE|
COMMITTEE|REPORTING_MANAGER), approver_reference_id, is_parallel, condition_expression
(jsonb), allows_delegation, sla_hours, on_reject (TERMINATE|RETURN_TO_STEP)`

**`committee`** — `id, code, name, quorum_type (ANY|MAJORITY|ALL|CHAIR_ONLY), status`
**`committee_member`** — `id, committee_id, affiliation_id,
role_in_committee (CHAIR|MEMBER|SECRETARY), valid_from, valid_to`

**`approval_request`** — `id, workflow_id, entity_type, entity_id,
requested_by_affiliation_id, status (PENDING|APPROVED|REJECTED|RETURNED|WITHDRAWN|
CANCELLED), current_step_sequence, context (jsonb), created_at, completed_at`

**`approval_action`** — `id, approval_request_id, step_id, actor_affiliation_id,
acting_for_affiliation_id, action (APPROVE|REJECT|RETURN|ABSTAIN), comments, acted_at`

**`approval_delegation`** — `id, from_affiliation_id, to_affiliation_id, workflow_id (NULL =
all), valid_from, valid_to, reason, created_by`

### Resolution rules

`DESIGNATION_AUTHORITY` is the primary mechanism. Resolve as:

1. Read the applicant's designation as of the request date.
2. Follow `designation.approving_authority_designation_id`.
3. Find the active affiliation holding that designation, nearest in the org hierarchy.
4. If no explicit mapping exists → **ASM-13 fallback**: head of the applicant's org unit; if
   the applicant *is* the head, the head of the parent unit.
5. If the resolved approver has an active delegation → route to the delegate, recording both.
6. If the resolved approver is on approved leave and has no delegation → **ASM-14**:
   escalate to the next authority up.
7. If resolution still fails → route to `HR_MANAGER` and flag the request as
   `ROUTING_FALLBACK` so it is visible rather than silently stuck.

`COMMITTEE` resolution creates one pending action per active member and completes when the
quorum rule is satisfied.

### Exported service

```ts
submitForApproval({ workflowCode, entityType, entityId, requestedBy, context })
act({ requestId, actorAffiliationId, action, comments })
getPendingFor(affiliationId)
getRequestHistory(entityType, entityId)
previewRoute(workflowCode, applicantAffiliationId)   // simulation, no side effects
```

Emits `approval.request.approved`, `.rejected`, `.returned`.

### Screens

- Workflow designer — steps, resolution type, conditions, parallel toggle
- **Route simulator** — pick a workflow and an employee, see the resolved chain. Essential
  for the demo and for HR verification.
- Committee master and membership
- My delegations — set a delegate with dates
- My approvals — unified pending queue across all modules
- Request detail with the full action trail

### Acceptance

- A teaching staff leave request resolves to their Dean; non-teaching to their HOD
- A Dean's request resolves to the Vice Chancellor
- An unmapped designation resolves via the ASM-13 fallback
- A committee workflow completes only when the quorum is met
- With a delegation active, the delegate can act and the trail shows both names
- The route simulator output matches actual routing

---

# Phase 7 — Employee master (core)

Only what leave and approvals need. The full profile is Release 3.

**`employee_profile`** — `id, affiliation_id, official_email, official_mobile,
date_of_joining, confirmation_date, probation_end_date, blood_group,
emergency_contact_name, emergency_contact_phone, bank_account_encrypted, ifsc_encrypted`

### Screens

- Employee list with filters: cadre, category, department, status, designation
- Employee detail combining person, affiliation, assignment, status, documents
- Create employee wizard: person → affiliation → assignment → initial leave balances
- **Bulk import** — download template, upload CSV, validate with a row-level error report,
  then commit. Nothing is written until every row passes.
- Employee self-service profile view with correction request

### Acceptance

- Bulk import of 50 rows with 3 deliberate errors reports exactly those 3 and writes nothing
- Creating an employee triggers initial leave credit correctly pro-rated
- An employee can view their own record but not a colleague's

---

# Phase 8 — Leave configuration

The heart of the system. Everything is configuration.

### Data model

**`leave_type`**
```
id, code, name, short_name, sort_order, status,
entitlement_days, entitlement_source (FIXED|ACCRUAL|COMMITTEE|EARNED_FROM_ATTENDANCE|UNLIMITED),
credit_method (ANNUAL_UPFRONT|MONTHLY_ACCRUAL|PER_EVENT|NONE),
accrual_divisor_by_cadre (jsonb),      -- {"TEACHING":30,"NON_TEACHING":11}
prorate_on_joining, proration_method,
counts_intervening_holidays,           -- false for CL/SL, true for EL/MTL
allows_prefix_suffix_holidays,
max_consecutive_days, allows_authority_override, overflow_behaviour (LWP|REJECT|ALLOW),
carry_forward, max_accumulation, lapse_on (YEAR_END|FIXED_DAYS|NEVER), lapse_after_days,
encashable, encashment_min_service_years, encashable_accrued_from,
allows_half_day, is_paid, deducts_from_balance,
requires_document, document_required_after_days,
requires_reliever, min_advance_notice_days, allows_backdated,
requires_bond, fallback_leave_type_code,
approval_workflow_code
```

**`leave_type_eligibility`** — `id, leave_type_id, cadres[], employment_categories[],
employment_statuses[], min_service_months, gender, max_in_career, max_per_event,
requires_min_days_worked`

**`leave_type_combination`** — `id, leave_type_a_id, leave_type_b_id, is_allowed, note`

### Seed configuration — all sixteen types

| Code | Name | Entitle | Credit | Cadre | Category | Status | Holidays counted | Carry fwd | Cap | Max stretch | Half day | Doc |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| CL | Casual | 12 | Annual, pro-rated | Both | Regular | Any | No | No | — | 3, overridable → LWP | Yes | No |
| SCL | Special Casual | 12 (ASM-05) | Annual, pro-rated | Both | Consultant, Contract >11m | Any | No | No | — | — | Yes | No |
| AL | Academic | 10 | Annual | Teaching | Regular | Any | No | No | — | VC may exceed | No | Yes |
| OD | On Duty | Unlimited | None | Non-teaching | Regular | Any | No | — | — | — | No | Yes |
| SL | Sick | 10 | Annual | Both | Regular | Any | No | Yes | 30 | — | Yes | If >3 days |
| EL | Earned | Accrual | Monthly, 1/30 T · 1/11 NT | Both | Regular | Confirmed to avail | **Yes** | Yes | 120 | 14, overridable | No | No |
| SV | Summer Vacation | 10 | Annual, in declared window | Teaching | Regular | Any | Yes | No | — | — | No | No |
| SABL | Sabbatical | ≤1 yr; 3 yr career | Committee | Teaching | Regular | 7 yrs service | Yes | — | — | — | No | Bond |
| STL | Study | ≤3 yrs | Committee | Teaching | Regular | 3 yrs service | Yes | — | — | — | No | Bond |
| EOL | Extraordinary | ≤2 yrs | Committee | Teaching | Permanent | 4 yrs service | Yes | — | — | — | No | Yes |
| MTL | Maternity | 180 | Per event | Both | Regular | 160 days worked / 12m | Yes | — | 2 children | — | No | Yes |
| PTL | Paternity | 15 | Per event | Both | Regular, male | ≤2 children | Yes | — | — | — | No | Yes |
| ADPL | Adoption | Committee | Committee | Both | Regular | — | Yes | — | — | — | No | Yes |
| SURL | Surrogacy | Committee | Committee | Both | Regular | — | Yes | — | — | — | No | Yes |
| COFF | Comp Off | Earned | From attendance (R2) | Non-teaching | Regular | Any | No | No | — | — | Yes | No |
| LWP | Leave Without Pay | Unlimited | None | Both | All | Any | Yes | — | 3 months | — | No | No |
| QL | Quarantine | 5–14/event | Per event, no debit | Both | Regular | Any | Yes | — | — | — | No | Yes |

Additional seeds: `SL → EL → LWP` fallback chain. Prohibited combinations: CL+SL, CL+EL.
Permitted: EL+SL with medical certificate, AL+EL. Advance notice: CL 1 day, EL 7 days,
AL and OD 2 days. Probationers eligible for CL, SL, ODL only (ASM-10). EL credited during
probation but not available until confirmation (ASM-16).

### Screens

- Leave type list and editor covering every field above
- Eligibility rule builder per type
- Combination matrix — a grid of types against types, each cell allowed or not
- Configuration audit — who changed which rule and when

### Acceptance

- All sixteen types seed correctly and are editable
- Changing `max_consecutive_days` for CL from 3 to 5 changes validation with no code change
- The combination matrix is symmetric and enforced
- No leave rule appears as a literal anywhere in `src/`

---

# Phase 9 — Leave rules engine

Pure functions in `domain/`. No I/O. This is where the exhaustive tests go.

### Required functions

```ts
getEligibleLeaveTypes(affiliation, asOf): LeaveType[]
calculateLeaveDays(leaveType, from, to, halfDay, calendar): LeaveDayCalculation
validateApplication(application, balance, config, history): ValidationResult
resolveOverflow(requested, available, leaveType): OverflowPlan
calculateAccrual(affiliation, period, workingDays, leaveType): Decimal
calculateProration(leaveType, joiningDate, year): Decimal
calculateYearEnd(balance, leaveType): { carryForward, lapse, withheld }
calculateEncashment(affiliation, balance, leaveType, asOf): EncashmentResult
checkVacationQuota(orgUnitId, dateRange, threshold): QuotaResult
```

### Rules to implement, each with a clause-citing test

1. **Eligibility** filters by cadre, category, employment status, service length, gender and
   career maxima. A probationer sees a visibly shorter list than a confirmed employee.
2. **Day counting** — for types with `counts_intervening_holidays = false`, exclude holidays
   and non-working days from the count. For `true`, count every calendar day. *This
   difference between CL and EL is the single most important behaviour to get right.*
3. **Half day** — permitted only where `allows_half_day`; deducts 0.5.
4. **Consecutive limit** — exceeding `max_consecutive_days` triggers `overflow_behaviour`.
   For CL this offers the authority an explicit override (ASM-08). Without override, days
   beyond the limit become LWP.
5. **Balance check** — insufficient balance triggers the fallback chain
   (`fallback_leave_type_code`), then LWP. The plan is shown to the applicant *before*
   submission: "4 days SL, 2 days EL, 1 day LWP."
6. **Combination** — reject prohibited pairs when a new application abuts or overlaps an
   existing approved one.
7. **Advance notice** — reject if fewer than `min_advance_notice_days` unless the type
   allows backdating or the applicant flags an emergency, which requires a reason.
8. **No postdated applications** (ASM/Policy 3.2) — reject any application whose start date
   is in the past, except SL and QL which permit retrospective filing with a document.
9. **Document requirement** — enforce `requires_document` and
   `document_required_after_days` (SL beyond 3 days).
10. **Reliever** — mandatory where `requires_reliever`. Reliever must be an active
    affiliation, not the applicant, and not themselves on approved leave for those dates.
11. **Accrual** — EL accrues monthly as `workingDaysInMonth / divisor[cadre]`, rounded to
    one decimal (ASM-01, ASM-02).
12. **Proration** — join on or before the 15th credits a full month; on or after the 16th
    credits half (ASM-18).
13. **Caps** — applied at credit. Excess is not credited; a `CAP_WITHHELD` ledger row
    records what was withheld (ASM-03).
14. **Year end** — lapse where `lapse_on = YEAR_END`; carry forward the rest within
    `max_accumulation`.
15. **Fixed-day lapse** — comp-off expires `lapse_after_days` (90) after it is earned.
16. **Encashment** — eligible where service ≥ `encashment_min_service_years` counted from
    date of joining; encashable balance is only that accrued on or after
    `encashable_accrued_from` (2025-01-01) (ASM-04).
17. **Vacation quota** — approving a summer vacation request that would drop departmental
    teaching presence below 50% returns a warning, not a block (ASM/Policy 3.4(f)).
18. **Notice period** — during `NOTICE_PERIOD` status, only SL is selectable.

### Acceptance

- Every rule above has at least one passing test citing its policy clause
- Two employees taking identical dates as CL and as EL produce different day counts when a
  holiday falls inside
- The overflow plan is correct for a three-way SL → EL → LWP split
- No rule reads a hardcoded number

---

# Phase 10 — Leave application and approval

### Data model

**`leave_application`** — `id, affiliation_id, leave_type_id, from_date, to_date,
is_half_day, half_day_session (FIRST|SECOND), total_days, working_days, reason,
contact_during_leave, reliever_affiliation_id, handover_notes, document_id,
status (DRAFT|PENDING|APPROVED|REJECTED|RETURNED|CANCELLED|WITHDRAWN),
approval_request_id, overflow_plan (jsonb), is_emergency, emergency_reason,
parent_application_id (extensions), cancelled_by, cancellation_reason,
external_assignment (bool, for sabbatical routing per ASM-15), bond_document_id`

**`leave_application_day`** — one row per day. `id, application_id, date,
day_type (FULL|HALF|HOLIDAY_EXCLUDED|WEEKLY_OFF), charged_leave_type_id, charged_days`

This per-day table is what makes the overflow plan and the holiday rule auditable.

### Screens

**Apply for leave**
- Leave type dropdown showing **only eligible types** for this person today
- Date range picker
- Live panel updating as dates change: total calendar days, working days, holidays excluded
  (listed by name), days chargeable, current balance, balance after
- Overflow plan shown explicitly before submission
- Reliever picker with handover notes where required
- Document upload where required
- Half-day toggle where permitted
- Validation messages citing the rule in plain language, not error codes

**My leave** — list, filters, status, cancel or withdraw, apply for extension.

**Approve leave** — the approver sees applicant, dates, type, reason, reliever, current
balance, leave history for 12 months, who else in the department is on leave in that window,
and any warnings (vacation quota, overflow). Actions: approve, reject, return with comment,
and where applicable the explicit "exercise discretion beyond limit" toggle.

**Committee approval** — for sabbatical and study leave: member list, individual decisions,
quorum progress, bond upload.

**HR leave desk** — search all applications, cancel an approved leave with a reason
(triggering refund to the ledger), manual balance adjustment with mandatory reason,
apply on behalf of an employee.

### Rules

- Balance is reserved on submission, committed on approval, released on rejection or cancel.
- Cancelling an approved leave refunds the ledger and writes a reversal entry — never
  deletes the original.
- Extension creates a **new application** linked by `parent_application_id`.
- The whole cancel-and-refile flow (Policy 3.2) must be demonstrable in the UI.

### Acceptance

- Applying for CL across a holiday shows the holiday excluded and named
- The same dates as EL show the holiday included
- A 5-day CL request shows the 3-day warning and the LWP split before submission
- The approver's discretion toggle converts the LWP days to CL
- Cancelling an approved leave restores the balance and both entries appear in the ledger
- Sabbatical with `external_assignment = true` routes through HPC; false routes to VC

---

# Phase 11 — Leave balance, ledger and jobs

### Data model

**`leave_balance`** — `id, affiliation_id, leave_type_id, year, opening_balance, credited,
availed, encashed, lapsed, adjusted, reserved, closing_balance` — a materialised view of the
ledger, never authoritative.

**`leave_ledger`** — append only, **the source of truth**. `id, affiliation_id,
leave_type_id, year, transaction_date, transaction_type (OPENING|CREDIT|ACCRUAL|DEBIT|
REVERSAL|LAPSE|CAP_WITHHELD|ENCASHMENT|ADJUSTMENT|TRANSFER_IN), days (signed), reference_type,
reference_id, reason, created_by, balance_after`

**`job_run`** — `id, job_code, started_at, completed_at, status, records_processed,
records_failed, parameters (jsonb), log (jsonb), triggered_by`

### Jobs

| Job | What it does |
|---|---|
| `leave.annualCredit` | Credits fixed-entitlement types for a year, pro-rated for joiners, applying caps |
| `leave.monthlyAccrual` | Accrues EL for a month from working days per cadre |
| `leave.yearEndProcessing` | Lapses, carries forward within caps, closes the year |
| `leave.compOffExpiry` | Lapses comp-off older than 90 days |
| `document.expiryCheck` | Notifies on documents and contracts expiring |
| `affiliation.probationCheck` | Notifies on probation reviews falling due |
| `approval.slaCheck` | Reminds on approvals past SLA |

All idempotent, one transaction per employee, full run log.

### Screens

- My balance — card per leave type showing entitlement, availed, balance, and for accrual
  types the projection to year end
- Ledger view per employee per type, every transaction with reason and running balance
- **Admin job runner** — list of jobs, parameters, Run button, run history with counts and
  errors. This is how year-end is demonstrated live.

### Acceptance

- Balance recomputed from the ledger always equals the stored balance; a reconciliation
  check reports zero discrepancies
- Running `annualCredit` twice for the same year produces no duplicate credit
- Year-end processing lapses CL, carries SL within 30 and EL within 120, and logs withheld
  amounts
- A manual adjustment requires a reason and appears in both ledger and audit

---

# Phase 12 — Reports and dashboards

- **Leave balance report** — by employee, department, cadre, leave type; exportable to CSV
- **Leave register** — all applications for a period with filters
- **Pending approvals report** — by approver, with ageing
- **Leave trend** — monthly availment by type and department (Recharts)
- **Employee dashboard** — my balances, my pending applications, my approvals queue
- **Manager dashboard** — team on leave today, pending my approval, department trend
- **HR dashboard** — headcount by cadre, category and department; leave availed this month;
  applications pending across the university; upcoming document expiries
- **Leadership dashboard** — university-wide headcount and leave summary

Every report respects org scoping. Every export is audited.

---

# Phase 13 — Demo data

Implement `prisma/seed/` exactly per `RELEASE-1-DEMO-DATA.md`.

Requirements: idempotent, fixed random seed, dates relative to run date, **seeded through
the service layer** so validation, audit and events fire. `pnpm seed` and `pnpm seed:reset`.
Console output lists demo logins and the scenario table with generated names.

### Acceptance

- Seeding an empty database produces a fully working demo in under two minutes
- All 36 scenarios from the demo data spec are present and verifiable
- Balances computed from the ledger match seeded expectations
- Every demo login works and lands on an appropriate dashboard

---

# Phase 14 — Demo readiness

- Responsive layouts; usable on a phone browser for apply and approve
- Loading and empty states on every screen
- Error boundaries; no raw stack traces
- Consistent university branding
- Keyboard navigation and sensible focus order
- A `/demo-guide` page in development listing the nine-step narrative from the demo data
  spec, with deep links into each screen
- Seed and reset runnable from the admin screen so the demo can be reset between audiences

### Final acceptance — the demo narrative runs end to end

1. Employee applies for CL across a holiday; holiday excluded and named
2. Employee applies 5 consecutive days; 3-day rule triggers; LWP split shown
3. Dean approves with discretion; split changes
4. Probationer's leave dropdown is visibly shorter; EL credited but unavailable
5. HR confirms the probationer; EL becomes available
6. Sabbatical routes through HPC with the bond recorded
7. Vacation quota warning fires for the Dean
8. Year-end processing runs from the admin screen; lapse, carry-forward and credit visible
9. Audit log traces one application end to end

---

## Build order summary

```
0  Setup                    1  Identity & Affiliation      2  Organisation
3  Access control           4  Calendar                    5  Docs/Notify/Audit
6  Approval engine          7  Employee master             8  Leave configuration
9  Leave rules engine      10  Application & approval     11  Balance, ledger, jobs
12 Reports                 13  Demo data                  14  Demo readiness
```

Phases 1–7 are the platform and are reused by every future release. Phases 8–11 are the
leave module. Do not begin Phase 9 until Phase 4 is complete — the rules engine depends
entirely on the calendar service.
