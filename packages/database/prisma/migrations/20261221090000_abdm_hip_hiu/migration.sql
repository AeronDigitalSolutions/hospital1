-- CreateTable
CREATE TABLE "abdm_link_requests" (
    "id" TEXT NOT NULL,
    "transactionId" TEXT NOT NULL,
    "abhaAddress" TEXT NOT NULL,
    "patientId" TEXT,
    "offered" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "requested" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "linkRefNumber" TEXT,
    "otpHash" TEXT,
    "otpExpiresAt" TIMESTAMP(3),
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "status" TEXT NOT NULL DEFAULT 'DISCOVERED',
    "lastError" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "abdm_link_requests_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "abdm_consents" (
    "id" TEXT NOT NULL,
    "role" TEXT NOT NULL,
    "consentId" TEXT NOT NULL,
    "consentRequestId" TEXT,
    "patientId" TEXT,
    "abhaAddress" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "hipId" TEXT,
    "hiuId" TEXT,
    "hiTypes" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "careContexts" JSONB NOT NULL DEFAULT '[]',
    "dateFrom" TIMESTAMP(3),
    "dateTo" TIMESTAMP(3),
    "dataEraseAt" TIMESTAMP(3),
    "purposeCode" TEXT,
    "detail" JSONB,
    "signature" TEXT,
    "keyPrivate" TEXT,
    "keyNonce" TEXT,
    "transactionId" TEXT,
    "transferStatus" TEXT,
    "transferError" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "abdm_consents_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "abdm_consent_requests" (
    "id" TEXT NOT NULL,
    "requestId" TEXT NOT NULL,
    "consentRequestId" TEXT,
    "patientId" TEXT NOT NULL,
    "abhaAddress" TEXT NOT NULL,
    "purposeCode" TEXT NOT NULL,
    "hiTypes" TEXT[],
    "dateFrom" TIMESTAMP(3) NOT NULL,
    "dateTo" TIMESTAMP(3) NOT NULL,
    "dataEraseAt" TIMESTAMP(3) NOT NULL,
    "requesterName" TEXT NOT NULL,
    "requestedById" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'SENDING',
    "lastError" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "abdm_consent_requests_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "abdm_health_records" (
    "id" TEXT NOT NULL,
    "consentRowId" TEXT NOT NULL,
    "transactionId" TEXT NOT NULL,
    "careContextReference" TEXT NOT NULL,
    "hipId" TEXT,
    "media" TEXT NOT NULL,
    "content" JSONB NOT NULL,
    "checksumOk" BOOLEAN NOT NULL,
    "receivedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "abdm_health_records_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "abdm_link_requests_transactionId_key" ON "abdm_link_requests"("transactionId");

-- CreateIndex
CREATE UNIQUE INDEX "abdm_link_requests_linkRefNumber_key" ON "abdm_link_requests"("linkRefNumber");

-- CreateIndex
CREATE INDEX "abdm_link_requests_abhaAddress_idx" ON "abdm_link_requests"("abhaAddress");

-- CreateIndex
CREATE UNIQUE INDEX "abdm_consents_transactionId_key" ON "abdm_consents"("transactionId");

-- CreateIndex
CREATE INDEX "abdm_consents_patientId_idx" ON "abdm_consents"("patientId");

-- CreateIndex
CREATE UNIQUE INDEX "abdm_consents_role_consentId_key" ON "abdm_consents"("role", "consentId");

-- CreateIndex
CREATE UNIQUE INDEX "abdm_consent_requests_requestId_key" ON "abdm_consent_requests"("requestId");

-- CreateIndex
CREATE UNIQUE INDEX "abdm_consent_requests_consentRequestId_key" ON "abdm_consent_requests"("consentRequestId");

-- CreateIndex
CREATE INDEX "abdm_consent_requests_patientId_createdAt_idx" ON "abdm_consent_requests"("patientId", "createdAt");

-- CreateIndex
CREATE INDEX "abdm_health_records_consentRowId_idx" ON "abdm_health_records"("consentRowId");

-- CreateIndex
CREATE UNIQUE INDEX "abdm_health_records_transactionId_careContextReference_key" ON "abdm_health_records"("transactionId", "careContextReference");

-- AddForeignKey
ALTER TABLE "abdm_health_records" ADD CONSTRAINT "abdm_health_records_consentRowId_fkey" FOREIGN KEY ("consentRowId") REFERENCES "abdm_consents"("id") ON DELETE CASCADE ON UPDATE CASCADE;
