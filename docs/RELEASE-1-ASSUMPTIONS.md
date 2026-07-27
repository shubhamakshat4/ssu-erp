# Release 1 — Assumptions Register

**Status:** Provisional. Every assumption below is a decision taken by the development team
in the absence of an answer from HR/IT. Each is implemented as **configuration, not code**,
so it can be corrected without a rebuild.

**How to use this document:** send it to HR and the IT team. Where an assumption is wrong,
change the value at the configuration key listed. Where an assumption is right, mark it
confirmed and it becomes policy of record.

**Do not treat any of these as settled.** They exist so the POC can be built and
demonstrated, not so the university can skip the decision.

---

## Part A — Assumptions derived from the Leave Policy

### ASM-01 · Earned leave is accrued monthly, not credited annually

**The ambiguity.** Policy 3.2 says total leave benefit is credited in the first week of
January. The Earned Leave section says EL is calculated against days actually worked, at
1/30 of working days for teaching and 1/11 for non-teaching. These describe two different
mechanisms.

**Assumption.** Fixed-entitlement leave types (CL, SL, AL, SV) are credited in full in the
first week of January. Earned Leave is accrued monthly against days actually worked in the
preceding month. January's opening EL balance is carry-forward only.

**Why.** This is standard practice in Indian institutions and is the only reading under
which "calculated against the number of days worked" can be true. Read the other way, EL
would have to be granted in January against days not yet worked, then clawed back on
separation.

**Config key.** `leave.type.EL.accrual_method = MONTHLY_ACCRUAL`

**Risk if wrong.** Moderate. Balances would be higher earlier in the year. Ledger design is
unaffected; only the timing of credit entries changes.

---

### ASM-02 · Working week is six days with alternate Saturdays off

**The ambiguity.** The policy never states the working pattern, but the 1/30 and 1/11 EL
formulas depend entirely on it.

**Assumption.** Monday to Saturday working, Sunday weekly off, second and fourth Saturday
non-working. Approximately 285 working days per year. Same pattern for teaching and
non-teaching.

**Consequence.** Teaching staff accrue roughly 9.5 EL days per year; non-teaching accrue
roughly 26. **This disparity is large and should be explicitly confirmed.** It is internally
coherent — teaching staff also receive summer vacation, which non-teaching do not — but it
is the kind of number that causes disputes if nobody has consciously agreed it.

**Config key.** `calendar.default.working_pattern`

**Risk if wrong.** High. Every EL balance in the system is wrong if the working-day base is
wrong. This is the single most important item on this list to confirm.

---

### ASM-03 · Accumulation caps are applied at the point of credit

**The ambiguity.** SL caps at 30 days and EL at 120. The policy does not say whether the
annual credit is still made when the balance is already at the cap.

**Assumption.** The cap is applied when credit is calculated. Excess is not credited. A
ledger entry of type `CAP_WITHHELD` records what would have been credited, so the employee
can see why.

**Why.** Crediting and immediately lapsing produces two confusing ledger lines for a
net-zero effect. Withholding is cleaner and is what employees expect.

**Config key.** `leave.cap_enforcement = AT_CREDIT`

**Risk if wrong.** Low. Same end balance either way; only ledger presentation differs.

---

### ASM-04 · Prior service counts toward encashment eligibility

**The ambiguity.** EL encashment requires ten years of service, and the policy adds that
"tenure period will be calculated after the implementation of this leave policy w.e.f. 1st
January 2025." Read literally, nobody is eligible until 2035.

**Assumption.** Total service including service before 2025 counts toward the ten-year
eligibility threshold. The 1 January 2025 clause governs **which leave days are encashable**
— only EL accrued on or after that date — not when the eligibility clock starts.

**Why.** The literal reading makes the clause inoperative for a decade, which is almost
certainly not the drafting intent. This reading gives both sentences meaning.

**Config keys.** `leave.EL.encashment_min_service_years = 10`,
`leave.EL.encashment_service_counts_from = DATE_OF_JOINING`,
`leave.EL.encashable_balance_accrued_from = 2025-01-01`

**Risk if wrong.** High, and financial. Confirm before any real full-and-final settlement
runs through the system.

---

### ASM-05 · Special Casual Leave is 12 days per year

**The ambiguity.** The policy establishes SCL for consultants and contract staff engaged
beyond eleven months, but never states a quantity.

**Assumption.** 12 days per calendar year, pro-rated by engagement start date, lapsing on
31 December. Mirrors the Casual Leave entitlement.

**Why.** SCL functions as the CL equivalent for non-regular staff, so parity with CL is the
most defensible default.

**Config key.** `leave.type.SCL.annual_entitlement = 12`

**Risk if wrong.** Low. A single number to change.

---

### ASM-06 · Quarantine leave is paid and does not debit any balance

**The ambiguity.** The policy defines duration (5 to 14 days) but says nothing about pay or
which balance it draws from.

**Assumption.** Quarantine Leave is fully paid, granted over and above all other
entitlements, and debits no balance. Requires a medical certificate on application and a
fitness certificate before rejoining. Maximum 14 days per occurrence, no annual cap.

**Why.** This follows CCS (Leave) Rule 551(A), which the policy cites in its references.
Quarantine leave exists to keep an infectious employee away from the workplace; charging it
to their own balance would discourage disclosure.

**Config key.** `leave.type.QL.deducts_from_balance = false`

**Risk if wrong.** Moderate. Affects payroll if it should have been unpaid.

---

### ASM-07 · Adoption and surrogacy leave is set by the committee per case

**The ambiguity.** Both are stated as "at the discretion of HPC" with no entitlement.

**Assumption.** The application routes to the High Power Committee, which enters an approved
number of days. The system pre-fills a suggested 180 days, aligning with the Maternity
Benefit Act provisions for adoptive and commissioning mothers, but the committee's entered
figure governs.

**Config key.** `leave.type.ADPL.entitlement_source = COMMITTEE_DECISION`

**Risk if wrong.** Low. The workflow handles any number.

---

### ASM-08 · Casual leave beyond three days requires an explicit discretion action

**The ambiguity.** Excess days beyond a three-day stretch are "treated under LWP", but the
approving authority "at his/her discretion can approve more than 3 days". Both cannot apply
by default.

**Assumption.** The employee applies for the full period. The approval screen shows a
warning and an explicit "exercise discretion to approve beyond 3 days" toggle. If the
authority does not use it, days 4 onward are recorded as LWP. If they do, all days are CL,
subject to available balance.

**Why.** Makes the discretion a conscious, recorded, auditable act rather than an implicit
default in either direction.

**Config keys.** `leave.type.CL.max_consecutive_days = 3`,
`leave.type.CL.overflow_behaviour = LWP_UNLESS_OVERRIDDEN`

**Risk if wrong.** Low.

---

### ASM-09 · Pre-natal leave falls within the 180 days of maternity leave

**The ambiguity.** "180 days paid Maternity Leave... This includes 6 weeks to 8 weeks of
pre-natal leave." The word "includes" suggests inclusion, but it is worth confirming.

**Assumption.** Pre-natal leave is within the 180 days, not additional. Maximum 8 weeks may
be taken before the expected delivery date.

**Why.** Both the policy wording and the Maternity Benefit Act structure support this.

**Config key.** `leave.type.MTL.prenatal_within_entitlement = true`

**Risk if wrong.** Moderate. Would extend total entitlement by up to eight weeks.

---

### ASM-10 · "OL" means Official Duty Leave

**The ambiguity.** Policy 3.2 grants probationers "CL, OL & SL". OL does not appear among
the sixteen defined leave types.

**Assumption.** OL is shorthand for Official Duty Leave (ODL). Probationers may therefore
take CL, SL, and whichever ODL sub-type matches their cadre.

**Risk if wrong.** Low, but confirm — it may be a leave type that was removed in drafting.

---

### ASM-11 · Official duty leave sub-types default by cadre but are not exclusive

**The ambiguity.** Academic Leave is restricted to teaching staff, On Duty to non-teaching.
This leaves no provision for a non-teaching employee attending a conference, or teaching
staff performing promotional or administrative duty off campus.

**Assumption.** ODL remains one leave type with two sub-types. The system defaults teaching
staff to AL and non-teaching to OD, but permits either cadre to apply for the other with a
mandatory justification field and approving authority consent.

**Why.** The strict reading creates a real operational gap that HR would end up handling
outside the system, which defeats the purpose.

**Config key.** `leave.type.ODL.cadre_restriction = PREFERRED_NOT_EXCLUSIVE`

**Risk if wrong.** Low.

---

### ASM-12 · Teaching staff receive no compensatory off outside the vacation period

**The ambiguity.** Compensatory Off is stated as applicable to non-teaching employees only.
Teaching staff receive earned leave at a 3:1 ratio for working during declared vacation, but
the policy provides nothing for teaching staff who work a declared holiday at other times.

**Assumption.** Strict reading — teaching staff receive no compensation for working a
declared holiday outside the vacation period.

**Why.** The alternative would be to invent an entitlement, which is worse than exposing the
gap. **This is flagged deliberately for HR attention:** the demo will make the inequity
visible, and HR should decide consciously rather than by omission.

**Config key.** `leave.compoff.eligible_cadres = [NON_TEACHING]`

**Risk if wrong.** Moderate, and visible to staff.

---

### ASM-13 · Unmapped designations route to their org unit head

**The ambiguity.** The approving authority table covers eleven designations. A university
has many more — assistant and deputy registrars, wardens, lab and technical staff,
facilities, security, hostel and transport staff.

**Assumption.** The eleven mapped designations are seeded exactly as the policy states. Any
designation without an explicit mapping routes to the head of its org unit. If the applicant
*is* the head of their org unit, it routes to the head of the parent org unit.

**Why.** Gives a correct, general fallback so the system functions with an incomplete table,
while leaving every explicit mapping intact.

**Config key.** `approval.default_resolution = ORG_UNIT_HEAD_THEN_PARENT`

**Risk if wrong.** Moderate. Wrong routing is visible immediately and correctable by adding
the missing mappings.

---

### ASM-14 · Approving authorities may delegate; otherwise requests escalate

**The ambiguity.** The policy says only that when a Dean or HOD is on leave, "the second
in-line command shall be available."

**Assumption.** Any approving authority may nominate a delegate for a date range. If no
delegation exists and the authority is on approved leave, requests route automatically to
the next authority up the chain. All delegated actions record both the actor and the person
they acted for.

**Config key.** `approval.absent_authority_behaviour = DELEGATE_ELSE_ESCALATE`

**Risk if wrong.** Low.

---

### ASM-15 · Sabbatical has two approval routes selected by a flag on the application

**The ambiguity.** The policy describes full-pay sabbatical approved by the Vice Chancellor
on the Dean's recommendation, and separately a reduced-pay route involving the High Power
Committee, the Vice Chancellor's recommendation and Core Committee approval, applicable
where the faculty holds an external fellowship or assignment.

**Assumption.** The application form carries a mandatory question: will you hold an external
fellowship, scholarship or paid assignment during the leave? Answering no routes Dean → Vice
Chancellor. Answering yes routes Dean → HPC → Vice Chancellor recommendation → Core
Committee, and the approved pay rate is recorded as part of the decision.

**Config key.** `approval.workflow.SABBATICAL` (two variants)

**Risk if wrong.** Low. Workflow definitions are configuration.

---

### ASM-16 · Probation is six months, extendable once by three months

**The ambiguity.** Never stated in the policy. The BRD says "typically 3–6 months".

**Assumption.** Six months for both teaching and non-teaching, extendable once by three
months on the reporting authority's recommendation. Probation review prompts are raised at
30, 60, 90 and 150 days.

**Config key.** `employment.probation_months` (per cadre)

**Risk if wrong.** Moderate. Probation end date changes when earned leave becomes available.

---

### ASM-17 · Half-day leave is permitted for casual and sick leave only

**The ambiguity.** The policy never mentions half days. The BRD's leave application form
includes a half-day option.

**Assumption.** Half-day leave is permitted for CL and SL only, in first-half or second-half
sessions. Not permitted for EL, ODL, vacation, or any long-form leave type.

**Config key.** `leave.type.*.allows_half_day`

**Risk if wrong.** Low.

---

### ASM-18 · Casual leave pro-rates monthly at half-day granularity

**The ambiguity.** None, strictly — but the mechanism has to be derived from the worked
example rather than a stated rule.

**Assumption.** Derived from the policy's own example (joining 16 February yields 10.5 CL):
CL accrues at one day per calendar month. Joining on or before the 15th of a month credits
a full day for that month; joining on or after the 16th credits a half day. The same
mechanism applies to all fixed-entitlement types.

**Config key.** `leave.proration_method = MONTHLY_HALF_DAY_GRANULARITY`

**Risk if wrong.** Low, but affects every mid-year joiner.

---

## Part B — Assumptions not derived from the Leave Policy

### ASM-19 · Notice period

Three months for teaching staff, one month for confirmed non-teaching staff, one month
during probation for both. The policy states only that leave other than sick leave cannot be
taken during notice.

`employment.notice_period_days` (per cadre and employment status)

---

### ASM-20 · Leave year and office hours

The leave year is the calendar year, 1 January to 31 December — stated explicitly in the
policy. Office hours are 09:30 to 17:30, taken from the compensatory off clause and applied
as the default working day.

---

### ASM-21 · Employee numbering

Existing employee numbers from the system being replaced are preserved on migration. New
joiners receive numbers from a configurable scheme. **This assumption is unverified and
directly affects the numbering service** — confirm whether current employee numbers appear
on ID cards, biometric devices or payroll records before go-live.

---

### ASM-22 · Organisational structure

The POC seeds a plausible structure — one legal entity, one campus, five faculties, and
supporting administrative departments. **This is placeholder data and must be replaced with
the university's actual structure before any demonstration to leadership.**

---

## Summary — what to confirm first

If HR can answer only three things, these are the three:

1. **ASM-02** — the working week, because every earned leave balance depends on it
2. **ASM-04** — encashment eligibility, because it is financial and affects settlements
3. **ASM-01** — whether earned leave is accrued or credited, because it determines the
   shape of the ledger

Everything else can be corrected by editing a configuration value after the demo.
