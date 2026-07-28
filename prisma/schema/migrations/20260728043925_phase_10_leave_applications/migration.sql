-- CreateEnum
CREATE TYPE "LeaveApplicationStatus" AS ENUM ('DRAFT', 'PENDING', 'APPROVED', 'REJECTED', 'RETURNED', 'CANCELLED', 'WITHDRAWN');

-- CreateEnum
CREATE TYPE "HalfDaySession" AS ENUM ('FIRST', 'SECOND');

-- CreateEnum
CREATE TYPE "LeaveDayType" AS ENUM ('FULL', 'HALF', 'HOLIDAY_EXCLUDED', 'WEEKLY_OFF');

-- CreateEnum
CREATE TYPE "LeaveTransactionType" AS ENUM ('OPENING', 'CREDIT', 'ACCRUAL', 'DEBIT', 'REVERSAL', 'LAPSE', 'CAP_WITHHELD', 'ENCASHMENT', 'ADJUSTMENT', 'TRANSFER_IN');

-- CreateTable
CREATE TABLE "leave_application" (
    "id" UUID NOT NULL,
    "affiliation_id" UUID NOT NULL,
    "leave_type_id" UUID NOT NULL,
    "from_date" DATE NOT NULL,
    "to_date" DATE NOT NULL,
    "is_half_day" BOOLEAN NOT NULL DEFAULT false,
    "half_day_session" "HalfDaySession",
    "total_days" DECIMAL(6,2) NOT NULL,
    "working_days" DECIMAL(6,2) NOT NULL,
    "reason" TEXT,
    "contact_during_leave" TEXT,
    "justification" TEXT,
    "reliever_affiliation_id" UUID,
    "handover_notes" TEXT,
    "document_id" UUID,
    "bond_document_id" UUID,
    "status" "LeaveApplicationStatus" NOT NULL DEFAULT 'DRAFT',
    "approval_request_id" UUID,
    "overflow_plan" JSONB,
    "is_emergency" BOOLEAN NOT NULL DEFAULT false,
    "emergency_reason" TEXT,
    "authority_override" BOOLEAN NOT NULL DEFAULT false,
    "authority_override_reason" TEXT,
    "parent_application_id" UUID,
    "external_assignment" BOOLEAN NOT NULL DEFAULT false,
    "cancelled_by" UUID,
    "cancellation_reason" TEXT,
    "cancelled_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    "created_by" UUID,
    "updated_by" UUID,
    "deleted_at" TIMESTAMPTZ(6),

    CONSTRAINT "leave_application_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "leave_application_day" (
    "id" UUID NOT NULL,
    "application_id" UUID NOT NULL,
    "date" DATE NOT NULL,
    "day_type" "LeaveDayType" NOT NULL,
    "charged_leave_type_id" UUID,
    "charged_days" DECIMAL(4,2) NOT NULL DEFAULT 0,
    "holiday_name" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    "created_by" UUID,
    "updated_by" UUID,

    CONSTRAINT "leave_application_day_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "leave_ledger" (
    "id" UUID NOT NULL,
    "affiliation_id" UUID NOT NULL,
    "leave_type_id" UUID NOT NULL,
    "year" INTEGER NOT NULL,
    "transaction_date" DATE NOT NULL,
    "transaction_type" "LeaveTransactionType" NOT NULL,
    "days" DECIMAL(8,2) NOT NULL,
    "reference_type" VARCHAR(64),
    "reference_id" UUID,
    "reason" TEXT,
    "balance_after" DECIMAL(8,2) NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by" UUID,

    CONSTRAINT "leave_ledger_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "leave_balance" (
    "id" UUID NOT NULL,
    "affiliation_id" UUID NOT NULL,
    "leave_type_id" UUID NOT NULL,
    "year" INTEGER NOT NULL,
    "opening_balance" DECIMAL(8,2) NOT NULL DEFAULT 0,
    "credited" DECIMAL(8,2) NOT NULL DEFAULT 0,
    "availed" DECIMAL(8,2) NOT NULL DEFAULT 0,
    "encashed" DECIMAL(8,2) NOT NULL DEFAULT 0,
    "lapsed" DECIMAL(8,2) NOT NULL DEFAULT 0,
    "adjusted" DECIMAL(8,2) NOT NULL DEFAULT 0,
    "reserved" DECIMAL(8,2) NOT NULL DEFAULT 0,
    "closing_balance" DECIMAL(8,2) NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    "created_by" UUID,
    "updated_by" UUID,

    CONSTRAINT "leave_balance_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "leave_application_affiliation_id_status_idx" ON "leave_application"("affiliation_id", "status");

-- CreateIndex
CREATE INDEX "leave_application_affiliation_id_from_date_idx" ON "leave_application"("affiliation_id", "from_date");

-- CreateIndex
CREATE INDEX "leave_application_leave_type_id_status_idx" ON "leave_application"("leave_type_id", "status");

-- CreateIndex
CREATE INDEX "leave_application_approval_request_id_idx" ON "leave_application"("approval_request_id");

-- CreateIndex
CREATE INDEX "leave_application_status_from_date_idx" ON "leave_application"("status", "from_date");

-- CreateIndex
CREATE INDEX "leave_application_day_date_idx" ON "leave_application_day"("date");

-- CreateIndex
CREATE UNIQUE INDEX "leave_application_day_application_id_date_key" ON "leave_application_day"("application_id", "date");

-- CreateIndex
CREATE INDEX "leave_ledger_affiliation_id_leave_type_id_year_idx" ON "leave_ledger"("affiliation_id", "leave_type_id", "year");

-- CreateIndex
CREATE INDEX "leave_ledger_affiliation_id_year_idx" ON "leave_ledger"("affiliation_id", "year");

-- CreateIndex
CREATE INDEX "leave_ledger_reference_type_reference_id_idx" ON "leave_ledger"("reference_type", "reference_id");

-- CreateIndex
CREATE INDEX "leave_ledger_transaction_date_idx" ON "leave_ledger"("transaction_date");

-- CreateIndex
CREATE INDEX "leave_balance_affiliation_id_year_idx" ON "leave_balance"("affiliation_id", "year");

-- CreateIndex
CREATE UNIQUE INDEX "leave_balance_affiliation_id_leave_type_id_year_key" ON "leave_balance"("affiliation_id", "leave_type_id", "year");

-- AddForeignKey
ALTER TABLE "leave_application" ADD CONSTRAINT "leave_application_leave_type_id_fkey" FOREIGN KEY ("leave_type_id") REFERENCES "leave_type"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "leave_application" ADD CONSTRAINT "leave_application_parent_application_id_fkey" FOREIGN KEY ("parent_application_id") REFERENCES "leave_application"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "leave_application_day" ADD CONSTRAINT "leave_application_day_application_id_fkey" FOREIGN KEY ("application_id") REFERENCES "leave_application"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "leave_application_day" ADD CONSTRAINT "leave_application_day_charged_leave_type_id_fkey" FOREIGN KEY ("charged_leave_type_id") REFERENCES "leave_type"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "leave_ledger" ADD CONSTRAINT "leave_ledger_leave_type_id_fkey" FOREIGN KEY ("leave_type_id") REFERENCES "leave_type"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "leave_balance" ADD CONSTRAINT "leave_balance_leave_type_id_fkey" FOREIGN KEY ("leave_type_id") REFERENCES "leave_type"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
