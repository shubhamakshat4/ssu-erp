-- CreateEnum
CREATE TYPE "UserAccountStatus" AS ENUM ('ACTIVE', 'SUSPENDED', 'LOCKED', 'DISABLED');

-- CreateEnum
CREATE TYPE "AuthProvider" AS ENUM ('CREDENTIALS', 'OIDC');

-- CreateEnum
CREATE TYPE "ScopeType" AS ENUM ('GLOBAL', 'LEGAL_ENTITY', 'ORG_UNIT', 'SELF');

-- CreateTable
CREATE TABLE "permission" (
    "id" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "module" TEXT NOT NULL,
    "resource" TEXT NOT NULL,
    "action" TEXT NOT NULL,
    "description" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    "created_by" UUID,
    "updated_by" UUID,
    "deleted_at" TIMESTAMPTZ(6),

    CONSTRAINT "permission_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "role" (
    "id" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "is_system" BOOLEAN NOT NULL DEFAULT false,
    "status" "MasterStatus" NOT NULL DEFAULT 'ACTIVE',
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    "created_by" UUID,
    "updated_by" UUID,
    "deleted_at" TIMESTAMPTZ(6),

    CONSTRAINT "role_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "role_permission" (
    "role_id" UUID NOT NULL,
    "permission_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by" UUID,

    CONSTRAINT "role_permission_pkey" PRIMARY KEY ("role_id","permission_id")
);

-- CreateTable
CREATE TABLE "user_account" (
    "id" UUID NOT NULL,
    "person_id" UUID NOT NULL,
    "username" TEXT NOT NULL,
    "official_email" TEXT,
    "auth_provider" "AuthProvider" NOT NULL DEFAULT 'CREDENTIALS',
    "external_subject_id" TEXT,
    "password_hash" TEXT,
    "status" "UserAccountStatus" NOT NULL DEFAULT 'ACTIVE',
    "mfa_enabled" BOOLEAN NOT NULL DEFAULT false,
    "last_login_at" TIMESTAMPTZ(6),
    "failed_login_count" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    "created_by" UUID,
    "updated_by" UUID,
    "deleted_at" TIMESTAMPTZ(6),

    CONSTRAINT "user_account_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "user_role_assignment" (
    "id" UUID NOT NULL,
    "user_account_id" UUID NOT NULL,
    "role_id" UUID NOT NULL,
    "scope_type" "ScopeType" NOT NULL,
    "scope_id" UUID,
    "valid_from" DATE NOT NULL,
    "valid_to" DATE,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    "created_by" UUID,
    "updated_by" UUID,
    "deleted_at" TIMESTAMPTZ(6),

    CONSTRAINT "user_role_assignment_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "permission_code_key" ON "permission"("code");

-- CreateIndex
CREATE INDEX "permission_module_resource_idx" ON "permission"("module", "resource");

-- CreateIndex
CREATE UNIQUE INDEX "role_code_key" ON "role"("code");

-- CreateIndex
CREATE UNIQUE INDEX "user_account_username_key" ON "user_account"("username");

-- CreateIndex
CREATE UNIQUE INDEX "user_account_official_email_key" ON "user_account"("official_email");

-- CreateIndex
CREATE UNIQUE INDEX "user_account_external_subject_id_key" ON "user_account"("external_subject_id");

-- CreateIndex
CREATE INDEX "user_account_person_id_idx" ON "user_account"("person_id");

-- CreateIndex
CREATE INDEX "user_role_assignment_user_account_id_valid_from_idx" ON "user_role_assignment"("user_account_id", "valid_from");

-- CreateIndex
CREATE INDEX "user_role_assignment_role_id_idx" ON "user_role_assignment"("role_id");

-- AddForeignKey
ALTER TABLE "role_permission" ADD CONSTRAINT "role_permission_role_id_fkey" FOREIGN KEY ("role_id") REFERENCES "role"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "role_permission" ADD CONSTRAINT "role_permission_permission_id_fkey" FOREIGN KEY ("permission_id") REFERENCES "permission"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "user_role_assignment" ADD CONSTRAINT "user_role_assignment_user_account_id_fkey" FOREIGN KEY ("user_account_id") REFERENCES "user_account"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "user_role_assignment" ADD CONSTRAINT "user_role_assignment_role_id_fkey" FOREIGN KEY ("role_id") REFERENCES "role"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- ---------------------------------------------------------------------------
-- Access control integrity.
-- ---------------------------------------------------------------------------

-- A role assignment's validity period must be ordered.
ALTER TABLE "user_role_assignment"
  ADD CONSTRAINT "user_role_assignment_period_ordered"
  CHECK ("valid_to" IS NULL OR "valid_to" >= "valid_from");

-- A scoped assignment must name its scope, and an unscoped one must not.
-- Without this, an ORG_UNIT assignment with a null scope silently widens to
-- everything, which is the failure mode that matters here.
ALTER TABLE "user_role_assignment"
  ADD CONSTRAINT "user_role_assignment_scope_consistent"
  CHECK (
    ("scope_type" IN ('GLOBAL', 'SELF') AND "scope_id" IS NULL)
    OR ("scope_type" IN ('LEGAL_ENTITY', 'ORG_UNIT') AND "scope_id" IS NOT NULL)
  );

-- The same role over the same scope, twice, is a duplicate rather than a wider grant.
CREATE UNIQUE INDEX "user_role_assignment_unique_live"
  ON "user_role_assignment" ("user_account_id", "role_id", "scope_type", COALESCE("scope_id", '00000000-0000-0000-0000-000000000000'::uuid))
  WHERE ("deleted_at" IS NULL);

CREATE UNIQUE INDEX "user_account_username_live" ON "user_account" ("username") WHERE ("deleted_at" IS NULL);
CREATE UNIQUE INDEX "role_code_live" ON "role" ("code") WHERE ("deleted_at" IS NULL);
CREATE UNIQUE INDEX "permission_code_live" ON "permission" ("code") WHERE ("deleted_at" IS NULL);
