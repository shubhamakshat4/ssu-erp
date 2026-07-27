-- CreateEnum
CREATE TYPE "EntitlementSource" AS ENUM ('FIXED', 'ACCRUAL', 'COMMITTEE', 'EARNED_FROM_ATTENDANCE', 'UNLIMITED');

-- CreateEnum
CREATE TYPE "CreditMethod" AS ENUM ('ANNUAL_UPFRONT', 'MONTHLY_ACCRUAL', 'PER_EVENT', 'NONE');

-- CreateEnum
CREATE TYPE "OverflowBehaviour" AS ENUM ('LWP', 'REJECT', 'ALLOW');

-- CreateEnum
CREATE TYPE "LapseRule" AS ENUM ('YEAR_END', 'FIXED_DAYS', 'NEVER');

-- CreateEnum
CREATE TYPE "ProrationMethod" AS ENUM ('MONTHLY_HALF_DAY_GRANULARITY', 'NONE');

-- CreateEnum
CREATE TYPE "LeaveTypeStatus" AS ENUM ('ACTIVE', 'INACTIVE');

-- CreateEnum
CREATE TYPE "CadreEnforcement" AS ENUM ('STRICT', 'PREFERRED');

-- CreateTable
CREATE TABLE "leave_type" (
    "id" UUID NOT NULL,
    "code" VARCHAR(16) NOT NULL,
    "name" TEXT NOT NULL,
    "short_name" VARCHAR(32) NOT NULL,
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "status" "LeaveTypeStatus" NOT NULL DEFAULT 'ACTIVE',
    "family_code" VARCHAR(16),
    "entitlement_days" DECIMAL(6,2),
    "entitlement_source" "EntitlementSource" NOT NULL,
    "credit_method" "CreditMethod" NOT NULL,
    "accrual_divisor_by_cadre" JSONB,
    "prorate_on_joining" BOOLEAN NOT NULL DEFAULT false,
    "proration_method" "ProrationMethod" NOT NULL DEFAULT 'NONE',
    "counts_intervening_holidays" BOOLEAN NOT NULL,
    "allows_prefix_suffix_holidays" BOOLEAN NOT NULL DEFAULT true,
    "max_consecutive_days" INTEGER,
    "allows_authority_override" BOOLEAN NOT NULL DEFAULT false,
    "overflow_behaviour" "OverflowBehaviour" NOT NULL DEFAULT 'REJECT',
    "carry_forward" BOOLEAN NOT NULL DEFAULT false,
    "max_accumulation" DECIMAL(6,2),
    "lapse_on" "LapseRule" NOT NULL DEFAULT 'YEAR_END',
    "lapse_after_days" INTEGER,
    "encashable" BOOLEAN NOT NULL DEFAULT false,
    "encashment_min_service_years" INTEGER,
    "encashable_accrued_from" DATE,
    "allows_half_day" BOOLEAN NOT NULL DEFAULT false,
    "is_paid" BOOLEAN NOT NULL DEFAULT true,
    "deducts_from_balance" BOOLEAN NOT NULL DEFAULT true,
    "requires_document" BOOLEAN NOT NULL DEFAULT false,
    "document_required_after_days" INTEGER,
    "requires_reliever" BOOLEAN NOT NULL DEFAULT false,
    "min_advance_notice_days" INTEGER,
    "allows_backdated" BOOLEAN NOT NULL DEFAULT false,
    "requires_bond" BOOLEAN NOT NULL DEFAULT false,
    "fallback_leave_type_code" VARCHAR(16),
    "approval_workflow_code" VARCHAR(64),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    "created_by" UUID,
    "updated_by" UUID,
    "deleted_at" TIMESTAMPTZ(6),

    CONSTRAINT "leave_type_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "leave_type_eligibility" (
    "id" UUID NOT NULL,
    "leave_type_id" UUID NOT NULL,
    "cadres" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "employment_categories" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "employment_statuses" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "cadre_enforcement" "CadreEnforcement" NOT NULL DEFAULT 'STRICT',
    "min_service_months" INTEGER,
    "gender" VARCHAR(16),
    "max_in_career" DECIMAL(6,2),
    "max_per_event" DECIMAL(6,2),
    "requires_min_days_worked" INTEGER,
    "note" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    "created_by" UUID,
    "updated_by" UUID,
    "deleted_at" TIMESTAMPTZ(6),

    CONSTRAINT "leave_type_eligibility_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "leave_type_combination" (
    "id" UUID NOT NULL,
    "leave_type_a_id" UUID NOT NULL,
    "leave_type_b_id" UUID NOT NULL,
    "is_allowed" BOOLEAN NOT NULL,
    "note" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    "created_by" UUID,
    "updated_by" UUID,
    "deleted_at" TIMESTAMPTZ(6),

    CONSTRAINT "leave_type_combination_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "leave_type_code_key" ON "leave_type"("code");

-- CreateIndex
CREATE INDEX "leave_type_status_sort_order_idx" ON "leave_type"("status", "sort_order");

-- CreateIndex
CREATE INDEX "leave_type_family_code_idx" ON "leave_type"("family_code");

-- CreateIndex
CREATE INDEX "leave_type_eligibility_leave_type_id_idx" ON "leave_type_eligibility"("leave_type_id");

-- CreateIndex
CREATE INDEX "leave_type_combination_leave_type_b_id_idx" ON "leave_type_combination"("leave_type_b_id");

-- CreateIndex
CREATE UNIQUE INDEX "leave_type_combination_leave_type_a_id_leave_type_b_id_key" ON "leave_type_combination"("leave_type_a_id", "leave_type_b_id");

-- AddForeignKey
ALTER TABLE "leave_type_eligibility" ADD CONSTRAINT "leave_type_eligibility_leave_type_id_fkey" FOREIGN KEY ("leave_type_id") REFERENCES "leave_type"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "leave_type_combination" ADD CONSTRAINT "leave_type_combination_leave_type_a_id_fkey" FOREIGN KEY ("leave_type_a_id") REFERENCES "leave_type"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "leave_type_combination" ADD CONSTRAINT "leave_type_combination_leave_type_b_id_fkey" FOREIGN KEY ("leave_type_b_id") REFERENCES "leave_type"("id") ON DELETE CASCADE ON UPDATE CASCADE;
