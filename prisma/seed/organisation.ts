/**
 * Organisation configuration — not demo data.
 *
 * The split matters. What is seeded here is *policy*: the designations named in
 * Leave Policy 3.3 and the approving-authority mapping between them, which
 * Phase 6 routes every leave request through. Getting that wrong sends requests
 * to the wrong person, which HR discovers late.
 *
 * What is *not* seeded here is the faculty and department structure. ASM-22 is
 * explicit that the POC's org structure is placeholder data and must be
 * replaced with the university's actual structure before any demonstration to
 * leadership — so it belongs with the demo data in Phase 13, where it is
 * obviously provisional, not here, where it would look settled.
 *
 * Idempotent: re-running updates names and mappings, never duplicates.
 */
import type { PrismaClient } from '@prisma/client';

const LEGAL_ENTITY = {
  code: 'SSU',
  name: 'Sri Sri University',
  registeredName: 'Sri Sri University',
  address: 'Ward No. 3, Sandhapur, Godisahi, Cuttack, Odisha 754006',
};

const GRADES = [
  { code: 'G10', name: 'Vice Chancellor', level: 100 },
  { code: 'G09', name: 'Registrar / Director', level: 90 },
  { code: 'G08', name: 'Professor', level: 80 },
  { code: 'G07', name: 'Associate Professor', level: 70 },
  { code: 'G06', name: 'Assistant Professor', level: 60 },
  { code: 'G05', name: 'Officer', level: 50 },
  { code: 'G04', name: 'Executive', level: 40 },
  { code: 'G03', name: 'Assistant', level: 30 },
  { code: 'G02', name: 'Technical', level: 20 },
  { code: 'G01', name: 'Support', level: 10 },
];

/**
 * Leave Policy 3.3, applied exactly as written.
 *
 * `approvedBy: null` is deliberate and load-bearing for the demo: those
 * designations exercise the ASM-13 fallback — head of the applicant's org unit,
 * and the parent unit's head if the applicant *is* that head. The demo data
 * spec asks for exactly these to be present and unmapped.
 *
 * `PRESIDENT` is not in the policy's table as an approvee; it exists because
 * the Vice Chancellor is approved by the President, and a mapping needs
 * somewhere to point.
 */
const DESIGNATIONS: {
  code: string;
  name: string;
  cadre: 'TEACHING' | 'NON_TEACHING';
  grade: string | null;
  isAcademic: boolean;
  approvedBy: string | null;
  sortOrder: number;
}[] = [
  { code: 'PRESIDENT', name: 'President', cadre: 'NON_TEACHING', grade: 'G10', isAcademic: false, approvedBy: null, sortOrder: 1 },
  { code: 'VC', name: 'Vice Chancellor', cadre: 'NON_TEACHING', grade: 'G10', isAcademic: false, approvedBy: 'PRESIDENT', sortOrder: 2 },
  { code: 'EXEC_REGISTRAR', name: 'Executive Registrar', cadre: 'NON_TEACHING', grade: 'G09', isAcademic: false, approvedBy: 'VC', sortOrder: 3 },
  { code: 'DIR_OPS', name: 'Director – Operations', cadre: 'NON_TEACHING', grade: 'G09', isAcademic: false, approvedBy: 'VC', sortOrder: 4 },
  { code: 'DEAN', name: 'Dean', cadre: 'TEACHING', grade: 'G08', isAcademic: true, approvedBy: 'VC', sortOrder: 5 },
  { code: 'COE', name: 'Controller of Examinations', cadre: 'NON_TEACHING', grade: 'G09', isAcademic: false, approvedBy: 'EXEC_REGISTRAR', sortOrder: 6 },
  { code: 'LIBRARIAN', name: 'Librarian', cadre: 'NON_TEACHING', grade: 'G09', isAcademic: false, approvedBy: 'EXEC_REGISTRAR', sortOrder: 7 },
  { code: 'DEP_LIBRARIAN', name: 'Deputy Librarian', cadre: 'NON_TEACHING', grade: 'G05', isAcademic: false, approvedBy: 'EXEC_REGISTRAR', sortOrder: 8 },
  { code: 'DIR_CDOE', name: 'Director – CDOE', cadre: 'NON_TEACHING', grade: 'G09', isAcademic: false, approvedBy: 'EXEC_REGISTRAR', sortOrder: 9 },
  { code: 'HOD_NT', name: 'HOD (Non-Teaching)', cadre: 'NON_TEACHING', grade: 'G05', isAcademic: false, approvedBy: 'DIR_OPS', sortOrder: 10 },
  { code: 'PROFESSOR', name: 'Professor', cadre: 'TEACHING', grade: 'G08', isAcademic: true, approvedBy: 'DEAN', sortOrder: 11 },
  { code: 'ASSOC_PROF', name: 'Associate Professor', cadre: 'TEACHING', grade: 'G07', isAcademic: true, approvedBy: 'DEAN', sortOrder: 12 },
  { code: 'ASST_PROF', name: 'Assistant Professor', cadre: 'TEACHING', grade: 'G06', isAcademic: true, approvedBy: 'DEAN', sortOrder: 13 },

  // Deliberately unmapped, so the ASM-13 fallback is exercised and visible.
  { code: 'DEP_REGISTRAR', name: 'Deputy Registrar', cadre: 'NON_TEACHING', grade: 'G05', isAcademic: false, approvedBy: null, sortOrder: 20 },
  { code: 'ASST_REGISTRAR', name: 'Assistant Registrar', cadre: 'NON_TEACHING', grade: 'G04', isAcademic: false, approvedBy: null, sortOrder: 21 },
  { code: 'HOSTEL_WARDEN', name: 'Hostel Warden', cadre: 'NON_TEACHING', grade: 'G04', isAcademic: false, approvedBy: null, sortOrder: 22 },
  { code: 'LAB_TECH', name: 'Lab Technician', cadre: 'NON_TEACHING', grade: 'G02', isAcademic: false, approvedBy: null, sortOrder: 23 },
  { code: 'SECURITY_SUP', name: 'Security Supervisor', cadre: 'NON_TEACHING', grade: 'G02', isAcademic: false, approvedBy: null, sortOrder: 24 },
  { code: 'ACCOUNTS_OFFICER', name: 'Accounts Officer', cadre: 'NON_TEACHING', grade: 'G05', isAcademic: false, approvedBy: null, sortOrder: 25 },
  { code: 'SYS_ADMIN', name: 'Systems Administrator', cadre: 'NON_TEACHING', grade: 'G05', isAcademic: false, approvedBy: null, sortOrder: 26 },
];

export async function seedOrganisation(db: PrismaClient): Promise<void> {
  const entity = await db.legalEntity.upsert({
    where: { code: LEGAL_ENTITY.code },
    update: { name: LEGAL_ENTITY.name, registeredName: LEGAL_ENTITY.registeredName, address: LEGAL_ENTITY.address },
    create: { ...LEGAL_ENTITY, status: 'ACTIVE' },
  });
  console.log(`  legal entity ${entity.code} — ${entity.name}`);

  for (const grade of GRADES) {
    await db.grade.upsert({
      where: { code: grade.code },
      update: { name: grade.name, level: grade.level },
      create: { ...grade, status: 'ACTIVE' },
    });
  }
  console.log(`  ${GRADES.length} grades`);

  const gradeIds = new Map(
    (await db.grade.findMany({ select: { id: true, code: true } })).map((row) => [row.code, row.id]),
  );

  // Two passes. Every designation has to exist before any mapping can point at
  // one, and the policy chain runs upward.
  for (const designation of DESIGNATIONS) {
    const gradeId = designation.grade === null ? null : (gradeIds.get(designation.grade) ?? null);
    await db.designation.upsert({
      where: { code: designation.code },
      update: {
        name: designation.name,
        cadre: designation.cadre,
        isAcademic: designation.isAcademic,
        gradeId,
        sortOrder: designation.sortOrder,
      },
      create: {
        code: designation.code,
        name: designation.name,
        cadre: designation.cadre,
        isAcademic: designation.isAcademic,
        gradeId,
        sortOrder: designation.sortOrder,
        status: 'ACTIVE',
      },
    });
  }

  const designationIds = new Map(
    (await db.designation.findMany({ select: { id: true, code: true } })).map((row) => [row.code, row.id]),
  );

  let mapped = 0;
  for (const designation of DESIGNATIONS) {
    const authorityId =
      designation.approvedBy === null ? null : (designationIds.get(designation.approvedBy) ?? null);
    await db.designation.update({
      where: { code: designation.code },
      data: { approvingAuthorityDesignationId: authorityId },
    });
    if (authorityId !== null) mapped += 1;
  }

  console.log(`  ${DESIGNATIONS.length} designations, ${mapped} with an explicit approving authority`);
  console.log(
    `  ${DESIGNATIONS.length - mapped} left unmapped on purpose, to exercise the ASM-13 org-unit-head fallback`,
  );
}
