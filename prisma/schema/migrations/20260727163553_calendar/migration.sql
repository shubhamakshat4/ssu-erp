-- CreateEnum
CREATE TYPE "HolidayType" AS ENUM ('NATIONAL', 'FESTIVAL', 'DECLARED', 'RESTRICTED');

-- CreateEnum
CREATE TYPE "CalendarStatus" AS ENUM ('ACTIVE', 'INACTIVE');

-- CreateTable
CREATE TABLE "calendar" (
    "id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "year" INTEGER NOT NULL,
    "legal_entity_id" UUID,
    "location_id" UUID,
    "org_unit_id" UUID,
    "is_default" BOOLEAN NOT NULL DEFAULT false,
    "status" "CalendarStatus" NOT NULL DEFAULT 'ACTIVE',
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    "created_by" UUID,
    "updated_by" UUID,
    "deleted_at" TIMESTAMPTZ(6),

    CONSTRAINT "calendar_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "calendar_working_pattern" (
    "id" UUID NOT NULL,
    "calendar_id" UUID NOT NULL,
    "day_of_week" INTEGER NOT NULL,
    "is_working" BOOLEAN NOT NULL DEFAULT true,
    "is_half_day" BOOLEAN NOT NULL DEFAULT false,
    "week_of_month" INTEGER,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    "created_by" UUID,
    "updated_by" UUID,
    "deleted_at" TIMESTAMPTZ(6),

    CONSTRAINT "calendar_working_pattern_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "holiday" (
    "id" UUID NOT NULL,
    "calendar_id" UUID NOT NULL,
    "date" DATE NOT NULL,
    "name" TEXT NOT NULL,
    "type" "HolidayType" NOT NULL DEFAULT 'FESTIVAL',
    "is_optional" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    "created_by" UUID,
    "updated_by" UUID,
    "deleted_at" TIMESTAMPTZ(6),

    CONSTRAINT "holiday_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "declared_vacation" (
    "id" UUID NOT NULL,
    "calendar_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "start_date" DATE NOT NULL,
    "end_date" DATE NOT NULL,
    "applies_to_cadre" "Cadre"[],
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    "created_by" UUID,
    "updated_by" UUID,
    "deleted_at" TIMESTAMPTZ(6),

    CONSTRAINT "declared_vacation_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "calendar_year_status_idx" ON "calendar"("year", "status");

-- CreateIndex
CREATE INDEX "calendar_org_unit_id_year_idx" ON "calendar"("org_unit_id", "year");

-- CreateIndex
CREATE INDEX "calendar_location_id_year_idx" ON "calendar"("location_id", "year");

-- CreateIndex
CREATE UNIQUE INDEX "calendar_working_pattern_calendar_id_day_of_week_week_of_mo_key" ON "calendar_working_pattern"("calendar_id", "day_of_week", "week_of_month");

-- CreateIndex
CREATE INDEX "holiday_calendar_id_date_idx" ON "holiday"("calendar_id", "date");

-- CreateIndex
CREATE UNIQUE INDEX "holiday_calendar_id_date_name_key" ON "holiday"("calendar_id", "date", "name");

-- CreateIndex
CREATE INDEX "declared_vacation_calendar_id_start_date_idx" ON "declared_vacation"("calendar_id", "start_date");

-- AddForeignKey
ALTER TABLE "calendar_working_pattern" ADD CONSTRAINT "calendar_working_pattern_calendar_id_fkey" FOREIGN KEY ("calendar_id") REFERENCES "calendar"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "holiday" ADD CONSTRAINT "holiday_calendar_id_fkey" FOREIGN KEY ("calendar_id") REFERENCES "calendar"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "declared_vacation" ADD CONSTRAINT "declared_vacation_calendar_id_fkey" FOREIGN KEY ("calendar_id") REFERENCES "calendar"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- ---------------------------------------------------------------------------
-- Calendar integrity.
-- ---------------------------------------------------------------------------

ALTER TABLE "calendar_working_pattern"
  ADD CONSTRAINT "calendar_working_pattern_day_range" CHECK ("day_of_week" BETWEEN 0 AND 6);

-- 1 to 5: no month has a sixth occurrence of any weekday.
ALTER TABLE "calendar_working_pattern"
  ADD CONSTRAINT "calendar_working_pattern_week_range"
  CHECK ("week_of_month" IS NULL OR "week_of_month" BETWEEN 1 AND 5);

-- A half day that is not a working day is a contradiction.
ALTER TABLE "calendar_working_pattern"
  ADD CONSTRAINT "calendar_working_pattern_half_day_works"
  CHECK (NOT ("is_half_day" AND NOT "is_working"));

ALTER TABLE "declared_vacation"
  ADD CONSTRAINT "declared_vacation_period_ordered" CHECK ("end_date" >= "start_date");

-- One default calendar per legal entity per year, or resolution would be
-- arbitrary rather than deterministic.
CREATE UNIQUE INDEX "calendar_one_default_per_entity_year"
  ON "calendar" ("legal_entity_id", "year")
  WHERE ("is_default" AND "deleted_at" IS NULL AND "status" = 'ACTIVE');

-- Likewise one calendar per org unit per year, and one per location per year.
CREATE UNIQUE INDEX "calendar_one_per_org_unit_year"
  ON "calendar" ("org_unit_id", "year")
  WHERE ("org_unit_id" IS NOT NULL AND "deleted_at" IS NULL AND "status" = 'ACTIVE');

CREATE UNIQUE INDEX "calendar_one_per_location_year"
  ON "calendar" ("location_id", "year")
  WHERE ("location_id" IS NOT NULL AND "org_unit_id" IS NULL AND "deleted_at" IS NULL AND "status" = 'ACTIVE');
