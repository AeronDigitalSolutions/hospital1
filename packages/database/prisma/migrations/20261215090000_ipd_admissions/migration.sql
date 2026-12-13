-- AlterTable
ALTER TABLE "discharge_summaries" ADD COLUMN     "admissionId" TEXT,
ADD COLUMN     "investigationsSummary" TEXT,
ADD COLUMN     "proceduresDone" TEXT,
ADD COLUMN     "status" TEXT NOT NULL DEFAULT 'DRAFT',
ADD COLUMN     "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
ALTER COLUMN "authorizedById" DROP NOT NULL,
ALTER COLUMN "authorizedAt" DROP NOT NULL,
ALTER COLUMN "authorizedAt" DROP DEFAULT;

-- AlterTable
ALTER TABLE "inpatient_admissions" ADD COLUMN     "attendantName" TEXT,
ADD COLUMN     "attendantPhone" TEXT,
ADD COLUMN     "attendingDoctorId" TEXT,
ADD COLUMN     "createdById" TEXT,
ADD COLUMN     "creditApprovedById" TEXT,
ADD COLUMN     "dischargeInitiatedAt" TIMESTAMP(3),
ADD COLUMN     "dischargeType" TEXT,
ADD COLUMN     "dischargedById" TEXT,
ADD COLUMN     "finalInvoiceId" TEXT,
ADD COLUMN     "isMlc" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "provisionalDiagnosis" TEXT,
ADD COLUMN     "schemeCode" TEXT,
ADD COLUMN     "source" TEXT NOT NULL DEFAULT 'DIRECT',
ADD COLUMN     "sourceEncounterId" TEXT,
ADD COLUMN     "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

-- AlterTable
ALTER TABLE "prescription_items" ADD COLUMN     "stoppedAt" TIMESTAMP(3),
ADD COLUMN     "stoppedById" TEXT;

-- CreateTable
CREATE TABLE "bed_stays" (
    "id" TEXT NOT NULL,
    "admissionId" TEXT NOT NULL,
    "bedId" TEXT NOT NULL,
    "wardId" TEXT NOT NULL,
    "startAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "endAt" TIMESTAMP(3),
    "dailyRate" DECIMAL(10,2) NOT NULL,
    "reason" TEXT,
    "movedById" TEXT,

    CONSTRAINT "bed_stays_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "admission_deposits" (
    "id" TEXT NOT NULL,
    "receiptNumber" TEXT NOT NULL,
    "admissionId" TEXT NOT NULL,
    "amount" DECIMAL(12,2) NOT NULL,
    "method" TEXT NOT NULL,
    "reference" TEXT,
    "collectedById" TEXT NOT NULL,
    "collectedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "appliedInvoiceId" TEXT,

    CONSTRAINT "admission_deposits_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "bed_stays_admissionId_idx" ON "bed_stays"("admissionId");

-- CreateIndex
CREATE INDEX "bed_stays_bedId_idx" ON "bed_stays"("bedId");

-- CreateIndex
CREATE UNIQUE INDEX "admission_deposits_receiptNumber_key" ON "admission_deposits"("receiptNumber");

-- CreateIndex
CREATE UNIQUE INDEX "admission_deposits_reference_key" ON "admission_deposits"("reference");

-- CreateIndex
CREATE INDEX "admission_deposits_admissionId_idx" ON "admission_deposits"("admissionId");

-- CreateIndex
CREATE INDEX "admission_deposits_collectedAt_idx" ON "admission_deposits"("collectedAt");

-- CreateIndex
CREATE UNIQUE INDEX "discharge_summaries_admissionId_key" ON "discharge_summaries"("admissionId");

-- CreateIndex
CREATE UNIQUE INDEX "inpatient_admissions_encounterId_key" ON "inpatient_admissions"("encounterId");

-- CreateIndex
CREATE UNIQUE INDEX "inpatient_admissions_finalInvoiceId_key" ON "inpatient_admissions"("finalInvoiceId");

-- CreateIndex
CREATE INDEX "inpatient_admissions_status_idx" ON "inpatient_admissions"("status");

-- CreateIndex
CREATE UNIQUE INDEX "medication_administrations_prescriptionItemId_scheduledAt_key" ON "medication_administrations"("prescriptionItemId", "scheduledAt");

-- AddForeignKey
ALTER TABLE "inpatient_admissions" ADD CONSTRAINT "inpatient_admissions_bedId_fkey" FOREIGN KEY ("bedId") REFERENCES "beds"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "inpatient_admissions" ADD CONSTRAINT "inpatient_admissions_wardId_fkey" FOREIGN KEY ("wardId") REFERENCES "wards"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "bed_stays" ADD CONSTRAINT "bed_stays_admissionId_fkey" FOREIGN KEY ("admissionId") REFERENCES "inpatient_admissions"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "bed_stays" ADD CONSTRAINT "bed_stays_bedId_fkey" FOREIGN KEY ("bedId") REFERENCES "beds"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "admission_deposits" ADD CONSTRAINT "admission_deposits_admissionId_fkey" FOREIGN KEY ("admissionId") REFERENCES "inpatient_admissions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- Document numbers
CREATE SEQUENCE IF NOT EXISTS "admission_number_seq" START 1;
CREATE SEQUENCE IF NOT EXISTS "deposit_number_seq" START 1;
CREATE SEQUENCE IF NOT EXISTS "discharge_summary_number_seq" START 1;

-- A bed holds one active admission, and a patient has at most one active admission.
CREATE UNIQUE INDEX "inpatient_admissions_active_bed_key" ON "inpatient_admissions"("bedId") WHERE "status" IN ('ADMITTED', 'DISCHARGE_INITIATED');
CREATE UNIQUE INDEX "inpatient_admissions_active_patient_key" ON "inpatient_admissions"("patientId") WHERE "status" IN ('ADMITTED', 'DISCHARGE_INITIATED');
-- A bed has one open stay at a time.
CREATE UNIQUE INDEX "bed_stays_open_bed_key" ON "bed_stays"("bedId") WHERE "endAt" IS NULL;
ALTER TABLE "admission_deposits" ADD CONSTRAINT "admission_deposits_amount_check" CHECK ("amount" > 0);

-- Until now beds could be marked OCCUPIED without an admission (sample data). Occupancy is
-- now driven by admissions, so release beds that no admission holds.
UPDATE "beds" SET "status" = 'AVAILABLE' WHERE "status" = 'OCCUPIED'
  AND "id" NOT IN (SELECT "bedId" FROM "inpatient_admissions" WHERE "status" IN ('ADMITTED', 'DISCHARGE_INITIATED'));
