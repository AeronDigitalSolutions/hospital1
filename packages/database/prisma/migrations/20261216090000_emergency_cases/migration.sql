-- The old emergency_triages table was never written to (the module answered 501).
-- Refuse to drop it if a deployment somehow has rows in it.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM "emergency_triages") THEN
    RAISE EXCEPTION 'emergency_triages has data; migrate it to emergency_cases before applying this migration';
  END IF;
END $$;

-- DropForeignKey
ALTER TABLE "emergency_triages" DROP CONSTRAINT "emergency_triages_patientId_fkey";

-- DropTable
DROP TABLE "emergency_triages";

-- CreateTable
CREATE TABLE "emergency_cases" (
    "id" TEXT NOT NULL,
    "caseNumber" TEXT NOT NULL,
    "encounterId" TEXT NOT NULL,
    "patientId" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'WAITING',
    "arrivalAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "arrivalMode" TEXT NOT NULL DEFAULT 'WALK_IN',
    "broughtBy" TEXT,
    "broughtByPhone" TEXT,
    "referredFrom" TEXT,
    "chiefComplaint" TEXT NOT NULL,
    "isUnidentified" BOOLEAN NOT NULL DEFAULT false,
    "acuity" TEXT,
    "suggestedAcuity" TEXT,
    "acuityOverrideReason" TEXT,
    "dangerSigns" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "gcsScore" INTEGER,
    "triageNotes" TEXT,
    "triagedAt" TIMESTAMP(3),
    "triagedById" TEXT,
    "bedId" TEXT,
    "doctorId" TEXT,
    "seenAt" TIMESTAMP(3),
    "resuscitationStartedAt" TIMESTAMP(3),
    "resuscitationEndedAt" TIMESTAMP(3),
    "isMlc" BOOLEAN NOT NULL DEFAULT false,
    "mlcNumber" TEXT,
    "policeStation" TEXT,
    "policeInformedAt" TIMESTAMP(3),
    "disposition" TEXT,
    "dispositionAt" TIMESTAMP(3),
    "dispositionById" TEXT,
    "dispositionNotes" TEXT,
    "referredTo" TEXT,
    "timeOfDeath" TIMESTAMP(3),
    "admissionId" TEXT,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "emergency_cases_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "emergency_case_events" (
    "id" TEXT NOT NULL,
    "caseId" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "byId" TEXT,
    "details" JSONB,

    CONSTRAINT "emergency_case_events_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "emergency_cases_caseNumber_key" ON "emergency_cases"("caseNumber");

-- CreateIndex
CREATE UNIQUE INDEX "emergency_cases_encounterId_key" ON "emergency_cases"("encounterId");

-- CreateIndex
CREATE UNIQUE INDEX "emergency_cases_mlcNumber_key" ON "emergency_cases"("mlcNumber");

-- CreateIndex
CREATE UNIQUE INDEX "emergency_cases_admissionId_key" ON "emergency_cases"("admissionId");

-- CreateIndex
CREATE INDEX "emergency_cases_patientId_idx" ON "emergency_cases"("patientId");

-- CreateIndex
CREATE INDEX "emergency_cases_status_idx" ON "emergency_cases"("status");

-- CreateIndex
CREATE INDEX "emergency_cases_acuity_idx" ON "emergency_cases"("acuity");

-- CreateIndex
CREATE INDEX "emergency_cases_arrivalAt_idx" ON "emergency_cases"("arrivalAt");

-- CreateIndex
CREATE INDEX "emergency_case_events_caseId_at_idx" ON "emergency_case_events"("caseId", "at");

-- AddForeignKey
ALTER TABLE "emergency_cases" ADD CONSTRAINT "emergency_cases_patientId_fkey" FOREIGN KEY ("patientId") REFERENCES "patients"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "emergency_cases" ADD CONSTRAINT "emergency_cases_bedId_fkey" FOREIGN KEY ("bedId") REFERENCES "beds"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "emergency_case_events" ADD CONSTRAINT "emergency_case_events_caseId_fkey" FOREIGN KEY ("caseId") REFERENCES "emergency_cases"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- Case and MLC numbers
CREATE SEQUENCE IF NOT EXISTS emergency_case_number_seq;
CREATE SEQUENCE IF NOT EXISTS mlc_number_seq;

-- A patient has at most one open emergency case; a trolley holds at most one open case.
CREATE UNIQUE INDEX "emergency_cases_one_open_per_patient" ON "emergency_cases"("patientId") WHERE "status" <> 'DISPOSED';
CREATE UNIQUE INDEX "emergency_cases_one_open_per_bed" ON "emergency_cases"("bedId") WHERE "status" <> 'DISPOSED' AND "bedId" IS NOT NULL;
ALTER TABLE "emergency_cases" ADD CONSTRAINT "emergency_cases_acuity_check" CHECK ("acuity" IS NULL OR "acuity" IN ('RED','YELLOW','GREEN'));
ALTER TABLE "emergency_cases" ADD CONSTRAINT "emergency_cases_gcs_check" CHECK ("gcsScore" IS NULL OR "gcsScore" BETWEEN 3 AND 15);
