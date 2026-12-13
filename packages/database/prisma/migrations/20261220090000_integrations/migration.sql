-- AlterTable
ALTER TABLE "radiology_orders" ADD COLUMN     "imagesAvailableAt" TIMESTAMP(3),
ADD COLUMN     "pacsInstanceCount" INTEGER,
ADD COLUMN     "pacsSeriesCount" INTEGER;

-- CreateTable
CREATE TABLE "integration_messages" (
    "id" TEXT NOT NULL,
    "target" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "dedupeKey" TEXT,
    "payload" JSONB NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "maxAttempts" INTEGER NOT NULL DEFAULT 8,
    "nextAttemptAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lockedAt" TIMESTAMP(3),
    "lastError" TEXT,
    "lastHttpStatus" INTEGER,
    "correlationId" TEXT,
    "result" JSONB,
    "patientId" TEXT,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "completedAt" TIMESTAMP(3),

    CONSTRAINT "integration_messages_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "abha_verifications" (
    "id" TEXT NOT NULL,
    "patientId" TEXT NOT NULL,
    "loginHint" TEXT NOT NULL,
    "otpSystem" TEXT NOT NULL,
    "maskedId" TEXT NOT NULL,
    "txnId" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'OTP_SENT',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "profile" JSONB,
    "mismatches" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "userId" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "abha_verifications_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "abdm_link_tokens" (
    "abhaAddress" TEXT NOT NULL,
    "token" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "abdm_link_tokens_pkey" PRIMARY KEY ("abhaAddress")
);

-- CreateTable
CREATE TABLE "abdm_care_contexts" (
    "id" TEXT NOT NULL,
    "patientId" TEXT NOT NULL,
    "abhaAddress" TEXT NOT NULL,
    "referenceNumber" TEXT NOT NULL,
    "display" TEXT NOT NULL,
    "hiType" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "linkedAt" TIMESTAMP(3),
    "lastError" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "abdm_care_contexts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "abdm_share_requests" (
    "id" TEXT NOT NULL,
    "requestId" TEXT NOT NULL,
    "counterCode" TEXT,
    "abhaNumber" TEXT,
    "abhaAddress" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "gender" TEXT NOT NULL,
    "yearOfBirth" INTEGER,
    "dateOfBirth" TEXT,
    "mobile" TEXT,
    "address" TEXT,
    "tokenNumber" INTEGER NOT NULL,
    "tokenDate" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'NEW',
    "patientId" TEXT,
    "handledById" TEXT,
    "handledAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "abdm_share_requests_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "integration_messages_dedupeKey_key" ON "integration_messages"("dedupeKey");

-- CreateIndex
CREATE UNIQUE INDEX "integration_messages_correlationId_key" ON "integration_messages"("correlationId");

-- CreateIndex
CREATE INDEX "integration_messages_status_nextAttemptAt_idx" ON "integration_messages"("status", "nextAttemptAt");

-- CreateIndex
CREATE INDEX "integration_messages_target_createdAt_idx" ON "integration_messages"("target", "createdAt");

-- CreateIndex
CREATE INDEX "integration_messages_patientId_idx" ON "integration_messages"("patientId");

-- CreateIndex
CREATE INDEX "abha_verifications_patientId_idx" ON "abha_verifications"("patientId");

-- CreateIndex
CREATE UNIQUE INDEX "abdm_care_contexts_referenceNumber_key" ON "abdm_care_contexts"("referenceNumber");

-- CreateIndex
CREATE INDEX "abdm_care_contexts_patientId_idx" ON "abdm_care_contexts"("patientId");

-- CreateIndex
CREATE UNIQUE INDEX "abdm_share_requests_requestId_key" ON "abdm_share_requests"("requestId");

-- CreateIndex
CREATE INDEX "abdm_share_requests_status_createdAt_idx" ON "abdm_share_requests"("status", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "abdm_share_requests_tokenDate_tokenNumber_key" ON "abdm_share_requests"("tokenDate", "tokenNumber");

-- AddForeignKey
ALTER TABLE "abdm_care_contexts" ADD CONSTRAINT "abdm_care_contexts_patientId_fkey" FOREIGN KEY ("patientId") REFERENCES "patients"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- Guard rails the application relies on.
ALTER TABLE "integration_messages" ADD CONSTRAINT "integration_messages_status_check"
  CHECK ("status" IN ('PENDING', 'IN_PROGRESS', 'AWAITING_CALLBACK', 'SUCCEEDED', 'FAILED', 'DEAD', 'CANCELLED'));
ALTER TABLE "integration_messages" ADD CONSTRAINT "integration_messages_attempts_check" CHECK ("attempts" >= 0 AND "maxAttempts" >= 1);
ALTER TABLE "abha_verifications" ADD CONSTRAINT "abha_verifications_status_check"
  CHECK ("status" IN ('OTP_SENT', 'VERIFIED', 'LINKED', 'FAILED', 'EXPIRED'));
ALTER TABLE "abha_verifications" ADD CONSTRAINT "abha_verifications_otp_system_check" CHECK ("otpSystem" IN ('abdm', 'aadhaar'));
ALTER TABLE "abdm_care_contexts" ADD CONSTRAINT "abdm_care_contexts_status_check" CHECK ("status" IN ('PENDING', 'LINKED', 'FAILED'));
ALTER TABLE "abdm_care_contexts" ADD CONSTRAINT "abdm_care_contexts_hi_type_check"
  CHECK ("hiType" IN ('OPConsultation', 'Prescription', 'DiagnosticReport', 'DischargeSummary'));
ALTER TABLE "abdm_share_requests" ADD CONSTRAINT "abdm_share_requests_status_check" CHECK ("status" IN ('NEW', 'REGISTERED', 'DISMISSED'));
