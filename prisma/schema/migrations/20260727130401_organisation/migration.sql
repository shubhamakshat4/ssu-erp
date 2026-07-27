-- CreateEnum
CREATE TYPE "LegalEntityStatus" AS ENUM ('ACTIVE', 'INACTIVE');

-- CreateEnum
CREATE TYPE "OrgUnitType" AS ENUM ('UNIVERSITY', 'CAMPUS', 'SCHOOL', 'DEPARTMENT', 'SUB_DEPARTMENT', 'SECTION');

-- CreateEnum
CREATE TYPE "OrgUnitStatus" AS ENUM ('ACTIVE', 'INACTIVE');

-- CreateEnum
CREATE TYPE "OrgUnitChangeReason" AS ENUM ('CREATION', 'RENAME', 'REPARENT', 'HEAD_CHANGE', 'REORGANISATION');

-- CreateEnum
CREATE TYPE "LocationType" AS ENUM ('CAMPUS', 'BUILDING', 'FLOOR', 'OFFICE');

-- CreateEnum
CREATE TYPE "MasterStatus" AS ENUM ('ACTIVE', 'INACTIVE');

-- CreateTable
CREATE TABLE "legal_entity" (
    "id" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "registered_name" TEXT,
    "address" TEXT,
    "pan" VARCHAR(20),
    "tan" VARCHAR(20),
    "gstin" VARCHAR(20),
    "pf_establishment_code" VARCHAR(40),
    "esi_code" VARCHAR(40),
    "status" "LegalEntityStatus" NOT NULL DEFAULT 'ACTIVE',
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    "created_by" UUID,
    "updated_by" UUID,
    "deleted_at" TIMESTAMPTZ(6),

    CONSTRAINT "legal_entity_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "org_unit" (
    "id" UUID NOT NULL,
    "legal_entity_id" UUID NOT NULL,
    "parent_id" UUID,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "short_name" TEXT,
    "type" "OrgUnitType" NOT NULL,
    "cost_center_id" UUID,
    "status" "OrgUnitStatus" NOT NULL DEFAULT 'ACTIVE',
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    "created_by" UUID,
    "updated_by" UUID,
    "deleted_at" TIMESTAMPTZ(6),

    CONSTRAINT "org_unit_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "org_unit_history" (
    "id" UUID NOT NULL,
    "org_unit_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "parent_id" UUID,
    "head_affiliation_id" UUID,
    "change_reason" "OrgUnitChangeReason" NOT NULL,
    "effective_from" DATE NOT NULL,
    "effective_to" DATE,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    "created_by" UUID,
    "updated_by" UUID,
    "deleted_at" TIMESTAMPTZ(6),

    CONSTRAINT "org_unit_history_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "grade" (
    "id" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "level" INTEGER NOT NULL,
    "pay_scale_reference" TEXT,
    "status" "MasterStatus" NOT NULL DEFAULT 'ACTIVE',
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    "created_by" UUID,
    "updated_by" UUID,
    "deleted_at" TIMESTAMPTZ(6),

    CONSTRAINT "grade_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "designation" (
    "id" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "cadre" "Cadre" NOT NULL,
    "is_academic" BOOLEAN NOT NULL DEFAULT false,
    "grade_id" UUID,
    "approving_authority_designation_id" UUID,
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "status" "MasterStatus" NOT NULL DEFAULT 'ACTIVE',
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    "created_by" UUID,
    "updated_by" UUID,
    "deleted_at" TIMESTAMPTZ(6),

    CONSTRAINT "designation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "cost_center" (
    "id" UUID NOT NULL,
    "legal_entity_id" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "status" "MasterStatus" NOT NULL DEFAULT 'ACTIVE',
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    "created_by" UUID,
    "updated_by" UUID,
    "deleted_at" TIMESTAMPTZ(6),

    CONSTRAINT "cost_center_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "location" (
    "id" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "type" "LocationType" NOT NULL,
    "parent_id" UUID,
    "address" TEXT,
    "latitude" DECIMAL(9,6),
    "longitude" DECIMAL(9,6),
    "geofence_radius_m" INTEGER,
    "status" "MasterStatus" NOT NULL DEFAULT 'ACTIVE',
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    "created_by" UUID,
    "updated_by" UUID,
    "deleted_at" TIMESTAMPTZ(6),

    CONSTRAINT "location_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "legal_entity_code_key" ON "legal_entity"("code");

-- CreateIndex
CREATE INDEX "org_unit_parent_id_idx" ON "org_unit"("parent_id");

-- CreateIndex
CREATE INDEX "org_unit_status_idx" ON "org_unit"("status");

-- CreateIndex
CREATE UNIQUE INDEX "org_unit_legal_entity_id_code_key" ON "org_unit"("legal_entity_id", "code");

-- CreateIndex
CREATE INDEX "org_unit_history_org_unit_id_effective_from_idx" ON "org_unit_history"("org_unit_id", "effective_from");

-- CreateIndex
CREATE INDEX "org_unit_history_head_affiliation_id_idx" ON "org_unit_history"("head_affiliation_id");

-- CreateIndex
CREATE UNIQUE INDEX "grade_code_key" ON "grade"("code");

-- CreateIndex
CREATE UNIQUE INDEX "designation_code_key" ON "designation"("code");

-- CreateIndex
CREATE INDEX "designation_cadre_sort_order_idx" ON "designation"("cadre", "sort_order");

-- CreateIndex
CREATE INDEX "designation_approving_authority_designation_id_idx" ON "designation"("approving_authority_designation_id");

-- CreateIndex
CREATE UNIQUE INDEX "cost_center_legal_entity_id_code_key" ON "cost_center"("legal_entity_id", "code");

-- CreateIndex
CREATE UNIQUE INDEX "location_code_key" ON "location"("code");

-- CreateIndex
CREATE INDEX "location_parent_id_idx" ON "location"("parent_id");

-- AddForeignKey
ALTER TABLE "org_unit" ADD CONSTRAINT "org_unit_legal_entity_id_fkey" FOREIGN KEY ("legal_entity_id") REFERENCES "legal_entity"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "org_unit" ADD CONSTRAINT "org_unit_parent_id_fkey" FOREIGN KEY ("parent_id") REFERENCES "org_unit"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "org_unit" ADD CONSTRAINT "org_unit_cost_center_id_fkey" FOREIGN KEY ("cost_center_id") REFERENCES "cost_center"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "org_unit_history" ADD CONSTRAINT "org_unit_history_org_unit_id_fkey" FOREIGN KEY ("org_unit_id") REFERENCES "org_unit"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "designation" ADD CONSTRAINT "designation_grade_id_fkey" FOREIGN KEY ("grade_id") REFERENCES "grade"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "designation" ADD CONSTRAINT "designation_approving_authority_designation_id_fkey" FOREIGN KEY ("approving_authority_designation_id") REFERENCES "designation"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cost_center" ADD CONSTRAINT "cost_center_legal_entity_id_fkey" FOREIGN KEY ("legal_entity_id") REFERENCES "legal_entity"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "location" ADD CONSTRAINT "location_parent_id_fkey" FOREIGN KEY ("parent_id") REFERENCES "location"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- ---------------------------------------------------------------------------
-- Organisation integrity.
--
-- The service validates all of this and returns a readable AppError; these are
-- the backstop, so the invariants survive a direct SQL write or a bug in a
-- later phase. Cycle *detection* cannot be expressed declaratively — that lives
-- in the domain — but the one-hop case can, and it is the one a typo produces.
-- ---------------------------------------------------------------------------

-- A unit is never its own parent, and a location is never its own parent.
ALTER TABLE "org_unit"
  ADD CONSTRAINT "org_unit_not_own_parent" CHECK ("parent_id" IS NULL OR "parent_id" <> "id");

ALTER TABLE "location"
  ADD CONSTRAINT "location_not_own_parent" CHECK ("parent_id" IS NULL OR "parent_id" <> "id");

-- A designation never approves for itself; that would route a leave request to
-- the applicant.
ALTER TABLE "designation"
  ADD CONSTRAINT "designation_not_own_authority"
  CHECK ("approving_authority_designation_id" IS NULL OR "approving_authority_designation_id" <> "id");

-- One effective-dated history row per unit per day. Two rows in effect at once
-- means a report as of that date returns two department names.
ALTER TABLE "org_unit_history"
  ADD CONSTRAINT "org_unit_history_no_overlap"
  EXCLUDE USING gist (
    "org_unit_id" WITH =,
    daterange("effective_from", "effective_to" + 1, '[)') WITH &&
  )
  WHERE ("deleted_at" IS NULL);

ALTER TABLE "org_unit_history"
  ADD CONSTRAINT "org_unit_history_period_ordered"
  CHECK ("effective_to" IS NULL OR "effective_to" >= "effective_from");

-- Codes are user-facing and must stay unique among live rows. Soft-deleted rows
-- are excluded so a code can be reused after a unit is retired.
CREATE UNIQUE INDEX "grade_code_live" ON "grade" ("code") WHERE ("deleted_at" IS NULL);
CREATE UNIQUE INDEX "designation_code_live" ON "designation" ("code") WHERE ("deleted_at" IS NULL);
CREATE UNIQUE INDEX "location_code_live" ON "location" ("code") WHERE ("deleted_at" IS NULL);
CREATE UNIQUE INDEX "legal_entity_code_live" ON "legal_entity" ("code") WHERE ("deleted_at" IS NULL);
