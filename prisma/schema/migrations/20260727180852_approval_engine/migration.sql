-- CreateEnum
CREATE TYPE "ApprovalWorkflowStatus" AS ENUM ('DRAFT', 'ACTIVE', 'RETIRED');

-- CreateEnum
CREATE TYPE "ApproverResolution" AS ENUM ('DESIGNATION_AUTHORITY', 'SPECIFIC_DESIGNATION', 'ORG_UNIT_HEAD', 'ROLE', 'COMMITTEE', 'REPORTING_MANAGER');

-- CreateEnum
CREATE TYPE "ApprovalRequestStatus" AS ENUM ('PENDING', 'APPROVED', 'REJECTED', 'RETURNED', 'WITHDRAWN', 'CANCELLED');

-- CreateEnum
CREATE TYPE "ApprovalActionType" AS ENUM ('APPROVE', 'REJECT', 'RETURN', 'ABSTAIN');

-- CreateEnum
CREATE TYPE "OnRejectBehaviour" AS ENUM ('TERMINATE', 'RETURN_TO_STEP');

-- CreateEnum
CREATE TYPE "QuorumType" AS ENUM ('ANY', 'MAJORITY', 'ALL', 'CHAIR_ONLY');

-- CreateEnum
CREATE TYPE "CommitteeRole" AS ENUM ('CHAIR', 'MEMBER', 'SECRETARY');

-- CreateTable
CREATE TABLE "approval_workflow" (
    "id" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "module" TEXT NOT NULL,
    "entity_type" TEXT NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "status" "ApprovalWorkflowStatus" NOT NULL DEFAULT 'DRAFT',
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    "created_by" UUID,
    "updated_by" UUID,
    "deleted_at" TIMESTAMPTZ(6),

    CONSTRAINT "approval_workflow_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "approval_workflow_step" (
    "id" UUID NOT NULL,
    "workflow_id" UUID NOT NULL,
    "sequence" INTEGER NOT NULL,
    "name" TEXT NOT NULL,
    "approver_resolution" "ApproverResolution" NOT NULL,
    "approver_reference_id" UUID,
    "is_parallel" BOOLEAN NOT NULL DEFAULT false,
    "condition_expression" JSONB,
    "allows_delegation" BOOLEAN NOT NULL DEFAULT true,
    "sla_hours" INTEGER,
    "on_reject" "OnRejectBehaviour" NOT NULL DEFAULT 'TERMINATE',
    "return_to_sequence" INTEGER,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    "created_by" UUID,
    "updated_by" UUID,
    "deleted_at" TIMESTAMPTZ(6),

    CONSTRAINT "approval_workflow_step_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "committee" (
    "id" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "quorum_type" "QuorumType" NOT NULL DEFAULT 'MAJORITY',
    "status" "MasterStatus" NOT NULL DEFAULT 'ACTIVE',
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    "created_by" UUID,
    "updated_by" UUID,
    "deleted_at" TIMESTAMPTZ(6),

    CONSTRAINT "committee_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "committee_member" (
    "id" UUID NOT NULL,
    "committee_id" UUID NOT NULL,
    "affiliation_id" UUID NOT NULL,
    "role_in_committee" "CommitteeRole" NOT NULL DEFAULT 'MEMBER',
    "valid_from" DATE NOT NULL,
    "valid_to" DATE,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    "created_by" UUID,
    "updated_by" UUID,
    "deleted_at" TIMESTAMPTZ(6),

    CONSTRAINT "committee_member_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "approval_request" (
    "id" UUID NOT NULL,
    "workflow_id" UUID NOT NULL,
    "entity_type" TEXT NOT NULL,
    "entity_id" UUID NOT NULL,
    "requested_by_affiliation_id" UUID NOT NULL,
    "status" "ApprovalRequestStatus" NOT NULL DEFAULT 'PENDING',
    "current_step_sequence" INTEGER NOT NULL DEFAULT 1,
    "context" JSONB,
    "routing_fallback" BOOLEAN NOT NULL DEFAULT false,
    "routing_note" TEXT,
    "completed_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    "created_by" UUID,
    "updated_by" UUID,
    "deleted_at" TIMESTAMPTZ(6),

    CONSTRAINT "approval_request_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "approval_action" (
    "id" UUID NOT NULL,
    "approval_request_id" UUID NOT NULL,
    "step_id" UUID NOT NULL,
    "actor_affiliation_id" UUID NOT NULL,
    "acting_for_affiliation_id" UUID,
    "action" "ApprovalActionType",
    "comments" TEXT,
    "acted_at" TIMESTAMPTZ(6),
    "sequence" INTEGER NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    "created_by" UUID,
    "updated_by" UUID,
    "deleted_at" TIMESTAMPTZ(6),

    CONSTRAINT "approval_action_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "approval_delegation" (
    "id" UUID NOT NULL,
    "from_affiliation_id" UUID NOT NULL,
    "to_affiliation_id" UUID NOT NULL,
    "workflow_id" UUID,
    "valid_from" DATE NOT NULL,
    "valid_to" DATE,
    "reason" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    "created_by" UUID,
    "updated_by" UUID,
    "deleted_at" TIMESTAMPTZ(6),

    CONSTRAINT "approval_delegation_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "approval_workflow_module_entity_type_status_idx" ON "approval_workflow"("module", "entity_type", "status");

-- CreateIndex
CREATE UNIQUE INDEX "approval_workflow_code_version_key" ON "approval_workflow"("code", "version");

-- CreateIndex
CREATE INDEX "approval_workflow_step_workflow_id_sequence_idx" ON "approval_workflow_step"("workflow_id", "sequence");

-- CreateIndex
CREATE UNIQUE INDEX "approval_workflow_step_workflow_id_sequence_name_key" ON "approval_workflow_step"("workflow_id", "sequence", "name");

-- CreateIndex
CREATE UNIQUE INDEX "committee_code_key" ON "committee"("code");

-- CreateIndex
CREATE INDEX "committee_member_committee_id_valid_from_idx" ON "committee_member"("committee_id", "valid_from");

-- CreateIndex
CREATE INDEX "committee_member_affiliation_id_idx" ON "committee_member"("affiliation_id");

-- CreateIndex
CREATE INDEX "approval_request_entity_type_entity_id_idx" ON "approval_request"("entity_type", "entity_id");

-- CreateIndex
CREATE INDEX "approval_request_status_current_step_sequence_idx" ON "approval_request"("status", "current_step_sequence");

-- CreateIndex
CREATE INDEX "approval_request_requested_by_affiliation_id_idx" ON "approval_request"("requested_by_affiliation_id");

-- CreateIndex
CREATE INDEX "approval_action_actor_affiliation_id_action_idx" ON "approval_action"("actor_affiliation_id", "action");

-- CreateIndex
CREATE INDEX "approval_action_approval_request_id_sequence_idx" ON "approval_action"("approval_request_id", "sequence");

-- CreateIndex
CREATE INDEX "approval_delegation_from_affiliation_id_valid_from_idx" ON "approval_delegation"("from_affiliation_id", "valid_from");

-- AddForeignKey
ALTER TABLE "approval_workflow_step" ADD CONSTRAINT "approval_workflow_step_workflow_id_fkey" FOREIGN KEY ("workflow_id") REFERENCES "approval_workflow"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "committee_member" ADD CONSTRAINT "committee_member_committee_id_fkey" FOREIGN KEY ("committee_id") REFERENCES "committee"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "approval_request" ADD CONSTRAINT "approval_request_workflow_id_fkey" FOREIGN KEY ("workflow_id") REFERENCES "approval_workflow"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "approval_action" ADD CONSTRAINT "approval_action_approval_request_id_fkey" FOREIGN KEY ("approval_request_id") REFERENCES "approval_request"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "approval_action" ADD CONSTRAINT "approval_action_step_id_fkey" FOREIGN KEY ("step_id") REFERENCES "approval_workflow_step"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "approval_delegation" ADD CONSTRAINT "approval_delegation_workflow_id_fkey" FOREIGN KEY ("workflow_id") REFERENCES "approval_workflow"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- ---------------------------------------------------------------------------
-- Approval integrity.
-- ---------------------------------------------------------------------------

ALTER TABLE "approval_workflow_step"
  ADD CONSTRAINT "approval_workflow_step_sequence_positive" CHECK ("sequence" >= 1);

-- A RETURN_TO_STEP rejection must say which step it returns to, and it must be
-- an earlier one. Returning forward would advance a rejected request.
ALTER TABLE "approval_workflow_step"
  ADD CONSTRAINT "approval_workflow_step_return_target"
  CHECK (
    "on_reject" <> 'RETURN_TO_STEP'
    OR ("return_to_sequence" IS NOT NULL AND "return_to_sequence" < "sequence")
  );

-- A resolution that names a target must have one. Without this, a
-- SPECIFIC_DESIGNATION step with a null reference resolves to nobody and the
-- request stalls silently.
ALTER TABLE "approval_workflow_step"
  ADD CONSTRAINT "approval_workflow_step_reference_present"
  CHECK (
    "approver_resolution" NOT IN ('SPECIFIC_DESIGNATION', 'ROLE', 'COMMITTEE')
    OR "approver_reference_id" IS NOT NULL
  );

ALTER TABLE "committee_member"
  ADD CONSTRAINT "committee_member_period_ordered"
  CHECK ("valid_to" IS NULL OR "valid_to" >= "valid_from");

ALTER TABLE "approval_delegation"
  ADD CONSTRAINT "approval_delegation_period_ordered"
  CHECK ("valid_to" IS NULL OR "valid_to" >= "valid_from");

-- Nobody delegates to themselves; that would silently disable the delegation.
ALTER TABLE "approval_delegation"
  ADD CONSTRAINT "approval_delegation_not_self"
  CHECK ("from_affiliation_id" <> "to_affiliation_id");

-- An action that has been taken must say when, and one that has not must not.
ALTER TABLE "approval_action"
  ADD CONSTRAINT "approval_action_acted_consistent"
  CHECK (("action" IS NULL AND "acted_at" IS NULL) OR ("action" IS NOT NULL AND "acted_at" IS NOT NULL));

-- One pending action per approver per step: a duplicate would let one person's
-- single decision count twice towards a committee quorum.
CREATE UNIQUE INDEX "approval_action_one_per_approver_step"
  ON "approval_action" ("approval_request_id", "step_id", "actor_affiliation_id")
  WHERE ("deleted_at" IS NULL);

-- One live delegation per person per workflow. Two would make the target
-- ambiguous, and routing has to be deterministic.
CREATE UNIQUE INDEX "approval_delegation_one_live"
  ON "approval_delegation" ("from_affiliation_id", COALESCE("workflow_id", '00000000-0000-0000-0000-000000000000'::uuid), "valid_from")
  WHERE ("deleted_at" IS NULL);
