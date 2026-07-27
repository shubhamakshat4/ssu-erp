-- CreateEnum
CREATE TYPE "DocumentStatus" AS ENUM ('ACTIVE', 'SUPERSEDED', 'ARCHIVED');

-- CreateEnum
CREATE TYPE "NotificationChannel" AS ENUM ('IN_APP', 'EMAIL', 'SMS');

-- CreateEnum
CREATE TYPE "NotificationStatus" AS ENUM ('QUEUED', 'SENT', 'FAILED', 'READ');

-- CreateTable
CREATE TABLE "document" (
    "id" UUID NOT NULL,
    "owner_type" TEXT NOT NULL,
    "owner_id" UUID NOT NULL,
    "category" TEXT NOT NULL,
    "file_name" TEXT NOT NULL,
    "storage_key" TEXT NOT NULL,
    "content" BYTEA,
    "mime_type" TEXT NOT NULL,
    "size_bytes" INTEGER NOT NULL,
    "checksum" TEXT NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "supersedes_document_id" UUID,
    "uploaded_by" UUID,
    "uploaded_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "valid_from" DATE,
    "expires_on" DATE,
    "is_confidential" BOOLEAN NOT NULL DEFAULT false,
    "restricted_to_role_ids" UUID[],
    "status" "DocumentStatus" NOT NULL DEFAULT 'ACTIVE',
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    "created_by" UUID,
    "updated_by" UUID,
    "deleted_at" TIMESTAMPTZ(6),

    CONSTRAINT "document_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "notification_template" (
    "id" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "channel" "NotificationChannel" NOT NULL DEFAULT 'IN_APP',
    "locale" TEXT NOT NULL DEFAULT 'en',
    "subject_template" TEXT NOT NULL,
    "body_template" TEXT NOT NULL,
    "status" "MasterStatus" NOT NULL DEFAULT 'ACTIVE',
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    "created_by" UUID,
    "updated_by" UUID,
    "deleted_at" TIMESTAMPTZ(6),

    CONSTRAINT "notification_template_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "notification" (
    "id" UUID NOT NULL,
    "recipient_person_id" UUID NOT NULL,
    "template_code" TEXT NOT NULL,
    "channel" "NotificationChannel" NOT NULL DEFAULT 'IN_APP',
    "payload" JSONB,
    "entity_type" TEXT,
    "entity_id" UUID,
    "subject" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "status" "NotificationStatus" NOT NULL DEFAULT 'QUEUED',
    "queued_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "sent_at" TIMESTAMPTZ(6),
    "read_at" TIMESTAMPTZ(6),
    "failure_reason" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    "created_by" UUID,
    "updated_by" UUID,
    "deleted_at" TIMESTAMPTZ(6),

    CONSTRAINT "notification_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "document_supersedes_document_id_key" ON "document"("supersedes_document_id");

-- CreateIndex
CREATE INDEX "document_owner_type_owner_id_category_idx" ON "document"("owner_type", "owner_id", "category");

-- CreateIndex
CREATE INDEX "document_expires_on_idx" ON "document"("expires_on");

-- CreateIndex
CREATE INDEX "document_status_idx" ON "document"("status");

-- CreateIndex
CREATE UNIQUE INDEX "notification_template_code_key" ON "notification_template"("code");

-- CreateIndex
CREATE INDEX "notification_recipient_person_id_status_queued_at_idx" ON "notification"("recipient_person_id", "status", "queued_at");

-- CreateIndex
CREATE INDEX "notification_entity_type_entity_id_idx" ON "notification"("entity_type", "entity_id");

-- AddForeignKey
ALTER TABLE "document" ADD CONSTRAINT "document_supersedes_document_id_fkey" FOREIGN KEY ("supersedes_document_id") REFERENCES "document"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- ---------------------------------------------------------------------------
-- Document and notification integrity.
-- ---------------------------------------------------------------------------

ALTER TABLE "document"
  ADD CONSTRAINT "document_size_positive" CHECK ("size_bytes" > 0);

ALTER TABLE "document"
  ADD CONSTRAINT "document_version_positive" CHECK ("version" >= 1);

-- A validity window that ends before it begins is a data-entry error, and an
-- expiry job would silently never fire for it.
ALTER TABLE "document"
  ADD CONSTRAINT "document_validity_ordered"
  CHECK ("valid_from" IS NULL OR "expires_on" IS NULL OR "expires_on" >= "valid_from");

-- One live document per owner per category. Re-uploading supersedes rather than
-- adding a second current copy, so "the employee's contract" is unambiguous.
CREATE UNIQUE INDEX "document_one_active_per_category"
  ON "document" ("owner_type", "owner_id", "category")
  WHERE ("status" = 'ACTIVE' AND "deleted_at" IS NULL);

-- A notification that is read must have been sent.
ALTER TABLE "notification"
  ADD CONSTRAINT "notification_read_implies_sent"
  CHECK ("read_at" IS NULL OR "sent_at" IS NOT NULL);
