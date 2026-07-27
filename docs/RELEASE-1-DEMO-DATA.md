# Release 1 POC — Demo Data Specification

**Purpose.** Define the seed data for the proof of concept. This is a specification for
`prisma/seed.ts`, not a description of random test data.

**Governing principle: every seeded record exists to demonstrate something.** Do not
generate 200 random employees with random leave. Generate people whose situations make a
specific rule visible on screen. A demo succeeds when the audience sees the system enforce
a rule they recognise from their own policy.

All values follow `RELEASE-1-ASSUMPTIONS.md`. Volumes are deliberately small — the whole
seed should run in under a minute and occupy a few megabytes.

---

## 1. Organisation

**Legal entity:** Sri Sri University (one entity).

**Campus:** Cuttack (one campus). Buildings: Academic Block A, Academic Block B,
Administrative Block, Library, Hostel Block.

**Faculties (schools):** five, each with two or three departments.

> **Placeholder warning.** Use plausible names for development, but replace these with the
> university's actual faculty and department structure before any demonstration to
> leadership. Nothing undermines a demo faster than a Dean seeing a department that does
> not exist.

**Administrative departments:** Registrar's Office, Human Resources, Finance & Accounts,
Information Technology, Library, Hostel & Student Welfare, Estate & Maintenance, Security,
Transport, Admissions.

**Cost centres:** one per faculty, one per administrative department.

**Designations to seed** — with the approving authority mapping from Leave Policy 3.3
applied exactly:

| Designation | Cadre | Approving authority |
|---|---|---|
| Vice Chancellor | Non-teaching | President |
| Executive Registrar | Non-teaching | Vice Chancellor |
| Director – Operations | Non-teaching | Vice Chancellor |
| Dean | Teaching | Vice Chancellor |
| Controller of Examinations | Non-teaching | Executive Registrar |
| Librarian / Deputy Librarian | Non-teaching | Executive Registrar |
| Director – CDOE | Non-teaching | Executive Registrar |
| HOD (Non-Teaching) | Non-teaching | Director – Operations |
| Professor / Associate Professor / Assistant Professor | Teaching | Respective Dean |
| All other non-teaching designations | Non-teaching | Respective HOD |

Also seed designations with **no explicit mapping** — Deputy Registrar, Assistant Registrar,
Hostel Warden, Lab Technician, Security Supervisor, Accounts Officer, Systems Administrator
— so the ASM-13 fallback routing is exercised and visible.

---

## 2. Calendar

One default calendar for 2026, one for 2027 (so year-end rollover can be demonstrated).

- Working days: Monday to Saturday
- Weekly off: Sunday, plus second and fourth Saturday
- Holidays: seed a realistic Odisha holiday list — Republic Day, Holi, Utkal Divas,
  Good Friday, Raja, Independence Day, Ganesh Chaturthi, Nuakhai, Gandhi Jayanti,
  Durga Puja (multiple days), Diwali, Kartik Purnima, Christmas
- **Seed at least one holiday falling inside a leave period** for a demo employee, so the
  difference between casual leave (holiday excluded) and earned leave (holiday included)
  can be shown side by side. This is the single most persuasive rule to demonstrate.

Declared summer vacation period: a two-week window with 10 days of vacation entitlement.

---

## 3. Demo login accounts

Every demo narrative needs a login. Seed these with a shared, obvious development password
and display them on the login screen in development mode only.

| Login | Role | Demonstrates |
|---|---|---|
| `vc@demo.ssu` | Vice Chancellor | University-wide dashboards; approving Deans' leave |
| `registrar@demo.ssu` | Executive Registrar | Org structure, committee membership, approvals |
| `dirops@demo.ssu` | Director – Operations | Approving non-teaching HODs |
| `hrhead@demo.ssu` | HR Manager | Full HR access, configuration, year-end processing |
| `hrexec@demo.ssu` | HR Executive | Day-to-day HR operations, masked sensitive fields |
| `dean.mgmt@demo.ssu` | Dean | Approving teaching staff; summer vacation quota warning |
| `hod.finance@demo.ssu` | HOD (non-teaching) | Departmental scope, approving own team |
| `prof.confirmed@demo.ssu` | Professor | Standard employee self-service |
| `staff.probation@demo.ssu` | Assistant, on probation | Restricted leave eligibility |
| `guest.faculty@demo.ssu` | Guest faculty | Category-restricted leave types |
| `consultant@demo.ssu` | Consultant | Special casual leave only |
| `admin@demo.ssu` | System Administrator | Configuration, roles, audit log |

---

## 4. People

**Total: approximately 180.** Enough to look real, small enough to seed quickly.

- 95 teaching (Professors, Associate Professors, Assistant Professors across five faculties)
- 65 non-teaching (administrative departments)
- 12 contract and consultant
- 8 guest and visiting faculty

Use faker for names, contact details and addresses. **Do not use real names.** Generate
Indian names appropriate to the region.

Distribute joining dates deliberately:
- 20% joined more than 10 years ago (encashment eligibility)
- 30% joined 3 to 10 years ago
- 30% joined 1 to 3 years ago
- 20% joined within the last 12 months (pro-rating scenarios)
- At least 5 joined mid-month after the 15th, and 5 on or before the 15th, so ASM-18
  half-day pro-rating granularity is visible

---

## 5. Scenario cohort — the important part

These are named individuals seeded to demonstrate one specific rule each. Give them
memorable, distinguishable names so a demo script can refer to them.

| # | Scenario | What it demonstrates |
|---|---|---|
| 1 | Joined 16 February this year | Pro-rated credit of 10.5 CL — the policy's own worked example |
| 2 | Casual leave balance of 2, applying for 4 days | Balance shortfall and LWP overflow |
| 3 | Applying for 5 consecutive casual leave days | The 3-day stretch rule and the discretion toggle (ASM-08) |
| 4 | Sick leave balance at exactly 30 | Cap withholding at annual credit (ASM-03) |
| 5 | Earned leave balance at 118 | Approaching the 120 cap |
| 6 | Sick leave exhausted, applying for 5 sick days | Automatic cascade to earned leave, then LWP |
| 7 | On probation, 4 months in | EL credited but unavailable; only CL, SL and ODL selectable |
| 8 | Confirmed last week | EL becomes available on confirmation — show before and after |
| 9 | Leave spanning a declared holiday, taken as CL | Holiday **excluded** from the count |
| 10 | Same dates, taken as EL by a colleague | Holiday **included** — show the two side by side |
| 11 | Professor with 8 years' service, EL balance 60 | Encashment ineligible — under 10 years |
| 12 | Professor with 14 years' service, EL balance 95 | Encashment eligible; shows the 2025-onward encashable subset |
| 13 | Sabbatical application, no external fellowship | Dean → VC route (ASM-15) |
| 14 | Sabbatical application with external fellowship | Dean → HPC → VC → Core Committee route |
| 15 | Study leave application pending | Committee approval plus bond capture |
| 16 | Faculty on sabbatical with a recorded bond | Service obligation tracking |
| 17 | Female employee, maternity leave in progress | 180-day entitlement, pre-natal within it |
| 18 | Male employee, child born 2 months ago | Paternity eligibility window |
| 19 | Non-teaching staff who worked a declared holiday | Comp-off earned, expiry countdown |
| 20 | Comp-off expiring in 6 days | The 90-day lapse rule |
| 21 | Teaching staff who worked during summer vacation | 3:1 earned leave credit |
| 22 | Six teaching staff in one department, four requesting vacation | 50% presence quota warning to the Dean |
| 23 | Consultant engaged 14 months | Special casual leave only, no CL/EL/SL |
| 24 | Guest faculty | Most leave types unavailable — show the filtered dropdown |
| 25 | Contract employee converting to regular next month | Category transition without a duplicate record |
| 26 | Dean currently on approved leave | Delegation active — approvals routing to the delegate |
| 27 | Employee with no delegation, authority absent | Escalation to next authority (ASM-14) |
| 28 | HOD with additional charge of a second department | Dual assignment, approvals for both teams |
| 29 | Employee transferred between departments last month | Effective-dated assignment history |
| 30 | Employee promoted last quarter | Designation history and changed approval route |
| 31 | Employee with a contract expiring in 20 days | Renewal alert |
| 32 | Employee with a certificate expiring in 10 days | Document expiry alert |
| 33 | Employee absent without approval for 16 days | Abandonment flag (surfaces in Release 2) |
| 34 | Employee serving notice period | Only sick leave selectable |
| 35 | Employee with leave cancelled by HR and refiled | Cancel-and-refile audit trail |
| 36 | Employee with a manual balance adjustment | Ledger showing reason and actor |

---

## 6. Leave transaction volume

- **Historical:** 18 months of approved leave across the population, roughly 900 to 1,200
  applications, weighted realistically — casual leave most frequent, sabbatical rarest,
  more absence around festival periods.
- **Pending:** 25 to 35 applications sitting at various approval stages, spread across
  approvers so every demo login has something waiting.
- **Ledger:** every balance must be reconstructable from ledger entries. Do not seed a
  balance figure directly — seed the transactions and let the balance compute. If the seeded
  balance and the computed balance disagree, the engine has a bug and you want to find it
  now, not during the demo.

---

## 7. Supporting data

- **Documents:** 40 to 50 small placeholder PDFs across categories — certificates, medical
  certificates, contracts, bonds. Include several with expiry dates in the next 30 days.
- **Notifications:** 60 to 80 in the inbox across users, mixed read and unread, so the
  notification centre and the sent-mail viewer both look populated.
- **Audit log:** should populate naturally as the seeder runs through the service layer.
  **Seed through services, not direct database inserts**, so audit entries, validations and
  events fire exactly as they will in real use. This is slower to run but it tests the
  system while it builds the data.

---

## 8. Seeder requirements

- Idempotent — running twice must not duplicate anything
- `pnpm seed:reset` truncates and reseeds from clean
- Fixed random seed so the same data is generated every time; a demo that changes between
  rehearsal and performance is a liability
- Dates are relative to the run date, not hardcoded, so scenarios like "expiring in 6 days"
  stay true whenever it is run
- Console output at the end listing the demo logins and the scenario table with the actual
  generated names, so whoever runs the demo has a script

---

## 9. Suggested demo narrative

A ten-minute run through the system that exercises the platform without looking like a
feature tour:

1. **Log in as an employee.** Apply for casual leave over a period containing a holiday.
   The system shows the holiday excluded and the balance updating live.
2. **Apply for five consecutive days.** The three-day rule triggers; the excess is flagged
   as loss of pay.
3. **Log in as the Dean.** The request is waiting — routed by designation, not reporting
   line. Approve with discretion exercised, and show the difference.
4. **Log in as a probationer.** The leave dropdown is visibly shorter. Show earned leave
   credited but unavailable.
5. **Log in as HR.** Confirm the probationer. Return to their account — earned leave is now
   selectable.
6. **Show a sabbatical application** routing through the High Power Committee, with the bond
   recorded against it.
7. **Show the Dean's vacation quota warning** when a fourth request would breach the 50%
   presence rule.
8. **Run year-end processing from the admin screen.** Watch casual leave lapse, sick and
   earned leave carry forward within their caps, and the new year credit post.
9. **Open the audit log** and trace one leave application end to end — who applied, who
   approved, what changed, when.

That sequence demonstrates the identity model, org structure, calendar service, designation
routing, committee approvals, the rules engine, the ledger, scheduled processing and audit —
which is to say, the entire platform — without once mentioning the word architecture.
