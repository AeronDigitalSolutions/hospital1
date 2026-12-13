-- PHR app (ABDM P1-P4)
ALTER TABLE "abdm_consent_requests" ADD COLUMN "source" TEXT NOT NULL DEFAULT 'STAFF',
ADD COLUMN "hipId" TEXT,
ADD COLUMN "careContexts" JSONB;

CREATE TABLE "phr_gateway_requests" (
    "id" TEXT NOT NULL,
    "requestId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "patientId" TEXT NOT NULL,
    "abhaAddress" TEXT NOT NULL,
    "hipId" TEXT,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "result" JSONB,
    "error" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "phr_gateway_requests_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "phr_gateway_requests_requestId_key" ON "phr_gateway_requests"("requestId");
CREATE INDEX "phr_gateway_requests_patientId_createdAt_idx" ON "phr_gateway_requests"("patientId", "createdAt");

CREATE TABLE "abdm_subscriptions" (
    "id" TEXT NOT NULL,
    "requestId" TEXT NOT NULL,
    "subscriptionRequestId" TEXT,
    "subscriptionId" TEXT,
    "patientId" TEXT NOT NULL,
    "abhaAddress" TEXT NOT NULL,
    "categories" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "hiTypes" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "dateFrom" TIMESTAMP(3) NOT NULL,
    "dateTo" TIMESTAMP(3) NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'SENDING',
    "sources" JSONB,
    "events" INTEGER NOT NULL DEFAULT 0,
    "lastEventAt" TIMESTAMP(3),
    "lastError" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "abdm_subscriptions_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "abdm_subscriptions_requestId_key" ON "abdm_subscriptions"("requestId");
CREATE UNIQUE INDEX "abdm_subscriptions_subscriptionRequestId_key" ON "abdm_subscriptions"("subscriptionRequestId");
CREATE UNIQUE INDEX "abdm_subscriptions_subscriptionId_key" ON "abdm_subscriptions"("subscriptionId");
CREATE INDEX "abdm_subscriptions_patientId_idx" ON "abdm_subscriptions"("patientId");
