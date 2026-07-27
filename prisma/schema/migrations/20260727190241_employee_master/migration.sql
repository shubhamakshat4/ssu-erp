-- CreateEnum
CREATE TYPE "CorrectionRequestStatus" AS ENUM ('PENDING', 'ACCEPTED', 'REJECTED');

-- CreateTable
CREATE TABLE "employee_profile" (
    "id" UUID NOT NULL,
    "affiliation_id" UUID NOT NULL,
    "official_email" TEXT,
    "official_mobile" TEXT,
    "date_of_joining" DATE NOT NULL,
    "confirmation_date" DATE,
    "probation_end_date" DATE,
    "emergency_contact_name" TEXT,
    "emergency_contact_phone" TEXT,
    "bank_account_encrypted" TEXT,
    "bank_account_hint" VARCHAR(8),
    "ifsc_encrypted" TEXT,
    "ifsc_hint" VARCHAR(8),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    "created_by" UUID,
    "updated_by" UUID,
    "deleted_at" TIMESTAMPTZ(6),

    CONSTRAINT "employee_profile_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "profile_correction_request" (
    "id" UUID NOT NULL,
    "person_id" UUID NOT NULL,
    "affiliation_id" UUID,
    "field_key" TEXT NOT NULL,
    "current_value" TEXT,
    "requested_value" TEXT NOT NULL,
    "reason" TEXT,
    "status" "CorrectionRequestStatus" NOT NULL DEFAULT 'PENDING',
    "resolution_note" TEXT,
    "resolved_at" TIMESTAMPTZ(6),
    "resolved_by" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    "created_by" UUID,
    "updated_by" UUID,
    "deleted_at" TIMESTAMPTZ(6),

    CONSTRAINT "profile_correction_request_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "employee_profile_affiliation_id_key" ON "employee_profile"("affiliation_id");

-- CreateIndex
CREATE UNIQUE INDEX "employee_profile_official_email_key" ON "employee_profile"("official_email");

-- CreateIndex
CREATE INDEX "employee_profile_date_of_joining_idx" ON "employee_profile"("date_of_joining");

-- CreateIndex
CREATE INDEX "employee_profile_probation_end_date_idx" ON "employee_profile"("probation_end_date");

-- CreateIndex
CREATE INDEX "profile_correction_request_person_id_status_idx" ON "profile_correction_request"("person_id", "status");

-- CreateIndex
CREATE INDEX "profile_correction_request_status_created_at_idx" ON "profile_correction_request"("status", "created_at");

-- ---------------------------------------------------------------------------
-- Employee master integrity.
-- ---------------------------------------------------------------------------

-- Confirmation and probation end cannot precede joining. Earned leave becomes
-- available on confirmation (ASM-16), so a date before joining would make it
-- available before the employee existed.
ALTER TABLE "employee_profile"
  ADD CONSTRAINT "employee_profile_confirmation_after_joining"
  CHECK ("confirmation_date" IS NULL OR "confirmation_date" >= "date_of_joining");

ALTER TABLE "employee_profile"
  ADD CONSTRAINT "employee_profile_probation_after_joining"
  CHECK ("probation_end_date" IS NULL OR "probation_end_date" >= "date_of_joining");

-- A resolved correction request must say when and by whom.
ALTER TABLE "profile_correction_request"
  ADD CONSTRAINT "profile_correction_resolved_consistent"
  CHECK (
    ("status" = 'PENDING' AND "resolved_at" IS NULL)
    OR ("status" <> 'PENDING' AND "resolved_at" IS NOT NULL)
  );

CREATE UNIQUE INDEX "employee_profile_one_per_affiliation"
  ON "employee_profile" ("affiliation_id") WHERE ("deleted_at" IS NULL);
