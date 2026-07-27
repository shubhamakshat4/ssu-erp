/**
 * Approval workflows and committees.
 *
 * Configuration derived from policy, so it is seeded rather than left to the
 * demo. The two committees are named in the Leave Policy; the workflows encode
 * §3.3 routing and ASM-15's two sabbatical routes.
 *
 * ASM-15 is the interesting one. The policy describes two sabbatical routes —
 * Dean → Vice Chancellor for an ordinary one, and Dean → HPC → VC → Core
 * Committee where the faculty holds an external fellowship. Rather than two
 * workflows that HR must choose between, this is one workflow whose later steps
 * carry a condition on `externalAssignment`. The applicant answers a question;
 * the engine picks the route. Two workflows would eventually diverge in the
 * parts that should have stayed identical.
 */
import type { PrismaClient } from '@prisma/client';

const COMMITTEES = [
  { code: 'HPC', name: 'High Power Committee', quorumType: 'MAJORITY' as const },
  { code: 'CORE', name: 'Core Committee', quorumType: 'MAJORITY' as const },
];

type StepSeed = {
  sequence: number;
  name: string;
  approverResolution:
    | 'DESIGNATION_AUTHORITY'
    | 'SPECIFIC_DESIGNATION'
    | 'ORG_UNIT_HEAD'
    | 'ROLE'
    | 'COMMITTEE'
    | 'REPORTING_MANAGER';
  /** Resolved from a designation or committee code at seed time. */
  designationCode?: string;
  committeeCode?: string;
  slaHours?: number;
  conditionExpression?: unknown;
  onReject?: 'TERMINATE' | 'RETURN_TO_STEP';
  returnToSequence?: number;
};

const WORKFLOWS: {
  code: string;
  name: string;
  module: string;
  entityType: string;
  steps: StepSeed[];
}[] = [
  {
    code: 'LEAVE_STANDARD',
    name: 'Standard leave approval',
    module: 'leave',
    entityType: 'leave_application',
    steps: [
      {
        sequence: 1,
        name: 'Approving authority',
        // Policy §3.3, with the ASM-13 org-unit-head fallback behind it.
        approverResolution: 'DESIGNATION_AUTHORITY',
        slaHours: 48,
        onReject: 'TERMINATE',
      },
    ],
  },
  {
    code: 'LEAVE_SABBATICAL',
    name: 'Sabbatical leave (ASM-15)',
    module: 'leave',
    entityType: 'leave_application',
    steps: [
      {
        sequence: 1,
        name: 'Dean’s recommendation',
        approverResolution: 'DESIGNATION_AUTHORITY',
        slaHours: 120,
      },
      {
        sequence: 2,
        name: 'High Power Committee',
        approverResolution: 'COMMITTEE',
        committeeCode: 'HPC',
        slaHours: 336,
        // Only when the faculty holds an external fellowship or paid assignment.
        conditionExpression: { field: 'externalAssignment', op: 'eq', value: true },
      },
      {
        sequence: 3,
        name: 'Vice Chancellor',
        approverResolution: 'SPECIFIC_DESIGNATION',
        designationCode: 'VC',
        slaHours: 168,
      },
      {
        sequence: 4,
        name: 'Core Committee',
        approverResolution: 'COMMITTEE',
        committeeCode: 'CORE',
        slaHours: 336,
        conditionExpression: { field: 'externalAssignment', op: 'eq', value: true },
      },
    ],
  },
  {
    code: 'LEAVE_STUDY',
    name: 'Study leave',
    module: 'leave',
    entityType: 'leave_application',
    steps: [
      { sequence: 1, name: 'Dean’s recommendation', approverResolution: 'DESIGNATION_AUTHORITY', slaHours: 120 },
      {
        sequence: 2,
        name: 'High Power Committee',
        approverResolution: 'COMMITTEE',
        committeeCode: 'HPC',
        slaHours: 336,
      },
      {
        sequence: 3,
        name: 'Vice Chancellor',
        approverResolution: 'SPECIFIC_DESIGNATION',
        designationCode: 'VC',
        slaHours: 168,
      },
    ],
  },
  {
    code: 'LEAVE_COMMITTEE',
    name: 'Committee-decided leave (adoption, surrogacy, extraordinary)',
    module: 'leave',
    entityType: 'leave_application',
    steps: [
      { sequence: 1, name: 'Approving authority', approverResolution: 'DESIGNATION_AUTHORITY', slaHours: 72 },
      {
        sequence: 2,
        name: 'High Power Committee',
        approverResolution: 'COMMITTEE',
        committeeCode: 'HPC',
        slaHours: 336,
      },
    ],
  },
];

export async function seedApprovalWorkflows(db: PrismaClient): Promise<void> {
  for (const committee of COMMITTEES) {
    await db.committee.upsert({
      where: { code: committee.code },
      update: { name: committee.name, quorumType: committee.quorumType },
      create: { ...committee, status: 'ACTIVE' },
    });
  }
  console.log(`  ${COMMITTEES.length} committees (membership arrives with the demo data)`);

  const designationIds = new Map(
    (await db.designation.findMany({ select: { id: true, code: true } })).map((row) => [row.code, row.id]),
  );
  const committeeIds = new Map(
    (await db.committee.findMany({ select: { id: true, code: true } })).map((row) => [row.code, row.id]),
  );

  let created = 0;
  for (const workflow of WORKFLOWS) {
    const existing = await db.approvalWorkflow.findFirst({
      where: { code: workflow.code, status: 'ACTIVE', deletedAt: null },
    });
    // Idempotent: an active version already exists, so leave it and whatever
    // requests are in flight against it alone.
    if (existing !== null) continue;

    const row = await db.approvalWorkflow.create({
      data: {
        code: workflow.code,
        name: workflow.name,
        module: workflow.module,
        entityType: workflow.entityType,
        version: 1,
        status: 'ACTIVE',
      },
    });

    await db.approvalWorkflowStep.createMany({
      data: workflow.steps.map((step) => ({
        workflowId: row.id,
        sequence: step.sequence,
        name: step.name,
        approverResolution: step.approverResolution,
        approverReferenceId:
          step.committeeCode !== undefined
            ? (committeeIds.get(step.committeeCode) ?? null)
            : step.designationCode !== undefined
              ? (designationIds.get(step.designationCode) ?? null)
              : null,
        isParallel: step.approverResolution === 'COMMITTEE',
        allowsDelegation: step.approverResolution !== 'COMMITTEE',
        slaHours: step.slaHours ?? null,
        onReject: step.onReject ?? 'TERMINATE',
        returnToSequence: step.returnToSequence ?? null,
        conditionExpression:
          step.conditionExpression === undefined
            ? undefined
            : (JSON.parse(JSON.stringify(step.conditionExpression)) as object),
      })),
    });

    created += 1;
  }

  console.log(
    `  ${WORKFLOWS.length} approval workflows (${created} new), including ASM-15's two sabbatical routes in one definition`,
  );
}
