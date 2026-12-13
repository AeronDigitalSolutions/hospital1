-- CreateTable
CREATE TABLE "abha_sessions" (
    "id" TEXT NOT NULL,
    "flow" TEXT NOT NULL,
    "step" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "patientId" TEXT,
    "txnId" TEXT NOT NULL,
    "otpSystem" TEXT NOT NULL,
    "maskedId" TEXT NOT NULL,
    "loginRef" TEXT,
    "otpSentAt" TIMESTAMP(3) NOT NULL,
    "resends" INTEGER NOT NULL DEFAULT 0,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "data" JSONB,
    "xToken" TEXT,
    "tokenExpiresAt" TIMESTAMP(3),
    "consentHash" TEXT,
    "consentAt" TIMESTAMP(3),
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "abha_sessions_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "abha_sessions_userId_createdAt_idx" ON "abha_sessions"("userId", "createdAt");
