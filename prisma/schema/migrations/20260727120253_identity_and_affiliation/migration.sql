-- CreateEnum
CREATE TYPE "AffiliationType" AS ENUM ('EMPLOYMENT', 'CONTRACT', 'GUEST_ENGAGEMENT');

-- CreateEnum
CREATE TYPE "EmploymentCategory" AS ENUM ('REGULAR', 'CONTRACT', 'CONSULTANT', 'GUEST_FACULTY', 'VISITING_PROFESSOR', 'PROFESSOR_OF_PRACTICE', 'HONORARY', 'COLLABORATOR');

-- CreateEnum
CREATE TYPE "Cadre" AS ENUM ('TEACHING', 'NON_TEACHING');

-- CreateEnum
CREATE TYPE "AffiliationStatus" AS ENUM ('ACTIVE', 'ON_NOTICE', 'SEPARATED', 'SUSPENDED');

-- CreateEnum
CREATE TYPE "AssignmentType" AS ENUM ('PRIMARY', 'ADDITIONAL_CHARGE', 'DEPUTATION');

-- CreateEnum
CREATE TYPE "AssignmentChangeReason" AS ENUM ('JOINING', 'TRANSFER', 'PROMOTION', 'REDESIGNATION', 'DEPUTATION', 'ADDITIONAL_CHARGE', 'REORGANISATION');

-- CreateEnum
CREATE TYPE "EmploymentStatus" AS ENUM ('PROBATION', 'CONFIRMED', 'PROBATION_EXTENDED', 'NOTICE_PERIOD', 'SEPARATED', 'SUSPENDED');

-- CreateEnum
CREATE TYPE "AuditAction" AS ENUM ('CREATE', 'UPDATE', 'DELETE', 'APPROVE', 'REJECT', 'VIEW_SENSITIVE', 'EXPORT', 'LOGIN');

-- CreateEnum
CREATE TYPE "PersonStatus" AS ENUM ('ACTIVE', 'INACTIVE', 'DECEASED');

-- CreateEnum
CREATE TYPE "Gender" AS ENUM ('MALE', 'FEMALE', 'OTHER', 'UNDISCLOSED');

-- CreateEnum
CREATE TYPE "BloodGroup" AS ENUM ('A_POSITIVE', 'A_NEGATIVE', 'B_POSITIVE', 'B_NEGATIVE', 'AB_POSITIVE', 'AB_NEGATIVE', 'O_POSITIVE', 'O_NEGATIVE');

-- CreateEnum
CREATE TYPE "IdentifierType" AS ENUM ('AADHAAR', 'PAN', 'PASSPORT', 'PF', 'ESI', 'UAN');

-- CreateEnum
CREATE TYPE "AddressType" AS ENUM ('PERMANENT', 'CURRENT');

-- CreateEnum
CREATE TYPE "NumberingSchemeStatus" AS ENUM ('ACTIVE', 'INACTIVE');

-- CreateTable
CREATE TABLE "affiliation" (
    "id" UUID NOT NULL,
    "person_id" UUID NOT NULL,
    "type" "AffiliationType" NOT NULL,
    "employee_number" TEXT,
    "employment_category" "EmploymentCategory" NOT NULL,
    "cadre" "Cadre" NOT NULL,
    "start_date" DATE NOT NULL,
    "end_date" DATE,
    "status" "AffiliationStatus" NOT NULL DEFAULT 'ACTIVE',
    "is_primary" BOOLEAN NOT NULL DEFAULT false,
    "legal_entity_id" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    "created_by" UUID,
    "updated_by" UUID,
    "deleted_at" TIMESTAMPTZ(6),

    CONSTRAINT "affiliation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "affiliation_assignment" (
    "id" UUID NOT NULL,
    "affiliation_id" UUID NOT NULL,
    "org_unit_id" UUID,
    "designation_id" UUID,
    "grade_id" UUID,
    "cost_center_id" UUID,
    "location_id" UUID,
    "reports_to_affiliation_id" UUID,
    "assignment_type" "AssignmentType" NOT NULL,
    "change_reason" "AssignmentChangeReason" NOT NULL,
    "effective_from" DATE NOT NULL,
    "effective_to" DATE,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    "created_by" UUID,
    "updated_by" UUID,
    "deleted_at" TIMESTAMPTZ(6),

    CONSTRAINT "affiliation_assignment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "employment_status_history" (
    "id" UUID NOT NULL,
    "affiliation_id" UUID NOT NULL,
    "status" "EmploymentStatus" NOT NULL,
    "remarks" TEXT,
    "effective_from" DATE NOT NULL,
    "effective_to" DATE,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    "created_by" UUID,
    "updated_by" UUID,
    "deleted_at" TIMESTAMPTZ(6),

    CONSTRAINT "employment_status_history_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "audit_log" (
    "id" UUID NOT NULL,
    "occurred_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "actor_user_id" UUID,
    "actor_affiliation_id" UUID,
    "entity_type" TEXT NOT NULL,
    "entity_id" UUID NOT NULL,
    "action" "AuditAction" NOT NULL,
    "changed_fields" JSONB,
    "ip_address" INET,
    "user_agent" TEXT,
    "request_id" TEXT,

    CONSTRAINT "audit_log_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "person" (
    "id" UUID NOT NULL,
    "university_id" TEXT NOT NULL,
    "title" VARCHAR(16),
    "first_name" TEXT NOT NULL,
    "middle_name" TEXT,
    "last_name" TEXT NOT NULL,
    "preferred_name" TEXT,
    "date_of_birth" DATE,
    "gender" "Gender",
    "blood_group" "BloodGroup",
    "nationality" TEXT,
    "personal_email" TEXT,
    "personal_mobile" TEXT,
    "photo_document_id" UUID,
    "status" "PersonStatus" NOT NULL DEFAULT 'ACTIVE',
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    "created_by" UUID,
    "updated_by" UUID,
    "deleted_at" TIMESTAMPTZ(6),

    CONSTRAINT "person_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "person_identifier" (
    "id" UUID NOT NULL,
    "person_id" UUID NOT NULL,
    "type" "IdentifierType" NOT NULL,
    "value_encrypted" TEXT NOT NULL,
    "value_hint" VARCHAR(8),
    "is_verified" BOOLEAN NOT NULL DEFAULT false,
    "verified_at" TIMESTAMPTZ(6),
    "verified_by" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    "created_by" UUID,
    "updated_by" UUID,
    "deleted_at" TIMESTAMPTZ(6),

    CONSTRAINT "person_identifier_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "person_address" (
    "id" UUID NOT NULL,
    "person_id" UUID NOT NULL,
    "type" "AddressType" NOT NULL,
    "line1" TEXT NOT NULL,
    "line2" TEXT,
    "city" TEXT NOT NULL,
    "district" TEXT,
    "state" TEXT NOT NULL,
    "pincode" VARCHAR(12) NOT NULL,
    "country" TEXT NOT NULL DEFAULT 'India',
    "effective_from" DATE NOT NULL,
    "effective_to" DATE,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    "created_by" UUID,
    "updated_by" UUID,
    "deleted_at" TIMESTAMPTZ(6),

    CONSTRAINT "person_address_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "numbering_scheme" (
    "id" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "prefix" VARCHAR(16),
    "suffix" VARCHAR(16),
    "padding" INTEGER NOT NULL DEFAULT 5,
    "next_value" INTEGER NOT NULL DEFAULT 1,
    "status" "NumberingSchemeStatus" NOT NULL DEFAULT 'ACTIVE',
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    "created_by" UUID,
    "updated_by" UUID,
    "deleted_at" TIMESTAMPTZ(6),

    CONSTRAINT "numbering_scheme_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "affiliation_employee_number_key" ON "affiliation"("employee_number");

-- CreateIndex
CREATE INDEX "affiliation_person_id_idx" ON "affiliation"("person_id");

-- CreateIndex
CREATE INDEX "affiliation_status_idx" ON "affiliation"("status");

-- CreateIndex
CREATE INDEX "affiliation_cadre_employment_category_idx" ON "affiliation"("cadre", "employment_category");

-- CreateIndex
CREATE INDEX "affiliation_assignment_affiliation_id_assignment_type_effec_idx" ON "affiliation_assignment"("affiliation_id", "assignment_type", "effective_from");

-- CreateIndex
CREATE INDEX "affiliation_assignment_org_unit_id_idx" ON "affiliation_assignment"("org_unit_id");

-- CreateIndex
CREATE INDEX "affiliation_assignment_reports_to_affiliation_id_idx" ON "affiliation_assignment"("reports_to_affiliation_id");

-- CreateIndex
CREATE INDEX "employment_status_history_affiliation_id_effective_from_idx" ON "employment_status_history"("affiliation_id", "effective_from");

-- CreateIndex
CREATE INDEX "audit_log_entity_type_entity_id_occurred_at_idx" ON "audit_log"("entity_type", "entity_id", "occurred_at");

-- CreateIndex
CREATE INDEX "audit_log_actor_user_id_occurred_at_idx" ON "audit_log"("actor_user_id", "occurred_at");

-- CreateIndex
CREATE INDEX "audit_log_occurred_at_idx" ON "audit_log"("occurred_at");

-- CreateIndex
CREATE UNIQUE INDEX "person_university_id_key" ON "person"("university_id");

-- CreateIndex
CREATE INDEX "person_last_name_first_name_idx" ON "person"("last_name", "first_name");

-- CreateIndex
CREATE INDEX "person_status_idx" ON "person"("status");

-- CreateIndex
CREATE UNIQUE INDEX "person_identifier_person_id_type_deleted_at_key" ON "person_identifier"("person_id", "type", "deleted_at");

-- CreateIndex
CREATE INDEX "person_address_person_id_type_effective_from_idx" ON "person_address"("person_id", "type", "effective_from");

-- CreateIndex
CREATE UNIQUE INDEX "numbering_scheme_code_key" ON "numbering_scheme"("code");

-- AddForeignKey
ALTER TABLE "affiliation_assignment" ADD CONSTRAINT "affiliation_assignment_affiliation_id_fkey" FOREIGN KEY ("affiliation_id") REFERENCES "affiliation"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "employment_status_history" ADD CONSTRAINT "employment_status_history_affiliation_id_fkey" FOREIGN KEY ("affiliation_id") REFERENCES "affiliation"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "person_identifier" ADD CONSTRAINT "person_identifier_person_id_fkey" FOREIGN KEY ("person_id") REFERENCES "person"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "person_address" ADD CONSTRAINT "person_address_person_id_fkey" FOREIGN KEY ("person_id") REFERENCES "person"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- ---------------------------------------------------------------------------
-- Temporal integrity.
--
-- The application layer validates these and returns a readable AppError; these
-- constraints are the backstop, so the invariants hold against a direct SQL
-- write, a bad migration or a bug in a future phase. An effective-dated table
-- whose rows overlap silently returns two departments for one day, and the
-- report that exposes it is usually a year late.
--
-- daterange is half-open [from, to) so an inclusive effective_to needs +1 day.
-- A NULL effective_to means "still in effect" and extends to infinity.
-- ---------------------------------------------------------------------------

CREATE EXTENSION IF NOT EXISTS btree_gist;

-- Assignments of the same type, for one affiliation, must not overlap.
-- Different types may: an additional charge deliberately runs alongside a primary.
ALTER TABLE "affiliation_assignment"
  ADD CONSTRAINT "affiliation_assignment_no_overlap"
  EXCLUDE USING gist (
    "affiliation_id" WITH =,
    "assignment_type" WITH =,
    daterange("effective_from", "effective_to" + 1, '[)') WITH &&
  )
  WHERE ("deleted_at" IS NULL);

-- An affiliation holds exactly one employment status on any given day.
ALTER TABLE "employment_status_history"
  ADD CONSTRAINT "employment_status_history_no_overlap"
  EXCLUDE USING gist (
    "affiliation_id" WITH =,
    daterange("effective_from", "effective_to" + 1, '[)') WITH &&
  )
  WHERE ("deleted_at" IS NULL);

-- One address of each type per person at a time.
ALTER TABLE "person_address"
  ADD CONSTRAINT "person_address_no_overlap"
  EXCLUDE USING gist (
    "person_id" WITH =,
    "type" WITH =,
    daterange("effective_from", "effective_to" + 1, '[)') WITH &&
  )
  WHERE ("deleted_at" IS NULL);

-- A period cannot end before it begins.
ALTER TABLE "affiliation_assignment"
  ADD CONSTRAINT "affiliation_assignment_period_ordered"
  CHECK ("effective_to" IS NULL OR "effective_to" >= "effective_from");

ALTER TABLE "employment_status_history"
  ADD CONSTRAINT "employment_status_history_period_ordered"
  CHECK ("effective_to" IS NULL OR "effective_to" >= "effective_from");

ALTER TABLE "person_address"
  ADD CONSTRAINT "person_address_period_ordered"
  CHECK ("effective_to" IS NULL OR "effective_to" >= "effective_from");

ALTER TABLE "affiliation"
  ADD CONSTRAINT "affiliation_period_ordered"
  CHECK ("end_date" IS NULL OR "end_date" >= "start_date");

-- Exactly one primary affiliation per person among those that have not ended.
-- A person who converts from contract to regular keeps one person record and
-- gains a second affiliation; only the live one may be primary.
CREATE UNIQUE INDEX "affiliation_one_primary_per_person"
  ON "affiliation" ("person_id")
  WHERE ("is_primary" AND "deleted_at" IS NULL AND "status" <> 'SEPARATED');
