-- Operation theatre and ICU charting.
-- operation_bookings was an unused placeholder; refuse to drop it if anything was stored in it.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM "operation_bookings") THEN
    RAISE EXCEPTION 'operation_bookings has rows: migrate them to surgeries before applying this migration';
  END IF;
END $$;

-- DropForeignKey
ALTER TABLE "operation_bookings" DROP CONSTRAINT "operation_bookings_patientId_fkey";

-- DropTable
DROP TABLE "operation_bookings";

-- CreateTable
CREATE TABLE "operation_theatres" (
    "id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "isEmergency" BOOLEAN NOT NULL DEFAULT false,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "operation_theatres_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "surgeries" (
    "id" TEXT NOT NULL,
    "surgeryNumber" TEXT NOT NULL,
    "patientId" TEXT NOT NULL,
    "admissionId" TEXT NOT NULL,
    "encounterId" TEXT NOT NULL,
    "theatreId" TEXT NOT NULL,
    "procedureId" TEXT NOT NULL,
    "procedureName" TEXT NOT NULL,
    "side" TEXT NOT NULL DEFAULT 'NA',
    "priority" TEXT NOT NULL DEFAULT 'ELECTIVE',
    "diagnosis" TEXT NOT NULL,
    "scheduledStart" TIMESTAMP(3) NOT NULL,
    "scheduledEnd" TIMESTAMP(3) NOT NULL,
    "surgeonId" TEXT NOT NULL,
    "assistants" TEXT,
    "anaesthetistId" TEXT,
    "plannedAnaesthesia" TEXT NOT NULL,
    "bloodUnitsRequired" INTEGER NOT NULL DEFAULT 0,
    "status" TEXT NOT NULL DEFAULT 'SCHEDULED',
    "pacAt" TIMESTAMP(3),
    "pacById" TEXT,
    "asaGrade" INTEGER,
    "pacFitness" TEXT,
    "pac" JSONB,
    "preOp" JSONB,
    "preOpComplete" BOOLEAN NOT NULL DEFAULT false,
    "preOpAt" TIMESTAMP(3),
    "preOpById" TEXT,
    "signIn" JSONB,
    "signInAt" TIMESTAMP(3),
    "signInById" TEXT,
    "timeOut" JSONB,
    "timeOutAt" TIMESTAMP(3),
    "timeOutById" TEXT,
    "signOut" JSONB,
    "signOutAt" TIMESTAMP(3),
    "signOutById" TEXT,
    "inRoomAt" TIMESTAMP(3),
    "anaesthesiaStartAt" TIMESTAMP(3),
    "incisionAt" TIMESTAMP(3),
    "closureAt" TIMESTAMP(3),
    "anaesthesiaEndAt" TIMESTAMP(3),
    "outOfRoomAt" TIMESTAMP(3),
    "recoveryOutAt" TIMESTAMP(3),
    "anaesthesiaType" TEXT,
    "operativeNote" JSONB,
    "operativeNoteAt" TIMESTAMP(3),
    "operativeNoteById" TEXT,
    "aldreteScore" INTEGER,
    "recoveryNotes" TEXT,
    "destination" TEXT,
    "cancelReason" TEXT,
    "cancelledAt" TIMESTAMP(3),
    "cancelledById" TEXT,
    "rescheduleCount" INTEGER NOT NULL DEFAULT 0,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "surgeries_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "surgery_events" (
    "id" TEXT NOT NULL,
    "surgeryId" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "byId" TEXT,
    "details" JSONB,

    CONSTRAINT "surgery_events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "icu_observations" (
    "id" TEXT NOT NULL,
    "admissionId" TEXT NOT NULL,
    "patientId" TEXT NOT NULL,
    "recordedAt" TIMESTAMP(3) NOT NULL,
    "recordedById" TEXT NOT NULL,
    "heartRate" INTEGER,
    "systolic" INTEGER,
    "diastolic" INTEGER,
    "meanPressure" INTEGER,
    "respiratoryRate" INTEGER,
    "spo2" INTEGER,
    "temperature" DECIMAL(4,1),
    "cvp" INTEGER,
    "gcsEye" INTEGER,
    "gcsVerbal" INTEGER,
    "gcsMotor" INTEGER,
    "consciousness" TEXT,
    "pupils" TEXT,
    "rass" INTEGER,
    "painScore" INTEGER,
    "bloodSugar" INTEGER,
    "oxygenDevice" TEXT,
    "oxygenFlow" DECIMAL(5,1),
    "fio2" INTEGER,
    "ventMode" TEXT,
    "peep" INTEGER,
    "tidalVolume" INTEGER,
    "setRate" INTEGER,
    "peakPressure" INTEGER,
    "news2" INTEGER,
    "notes" TEXT,
    "voidedAt" TIMESTAMP(3),
    "voidedById" TEXT,
    "voidReason" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "icu_observations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "fluid_balance_entries" (
    "id" TEXT NOT NULL,
    "admissionId" TEXT NOT NULL,
    "patientId" TEXT NOT NULL,
    "at" TIMESTAMP(3) NOT NULL,
    "direction" TEXT NOT NULL,
    "route" TEXT NOT NULL,
    "volumeMl" INTEGER NOT NULL,
    "notes" TEXT,
    "recordedById" TEXT NOT NULL,
    "voidedAt" TIMESTAMP(3),
    "voidedById" TEXT,
    "voidReason" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "fluid_balance_entries_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "patient_devices" (
    "id" TEXT NOT NULL,
    "admissionId" TEXT NOT NULL,
    "patientId" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "site" TEXT,
    "details" TEXT,
    "insertedAt" TIMESTAMP(3) NOT NULL,
    "insertedById" TEXT NOT NULL,
    "removedAt" TIMESTAMP(3),
    "removedById" TEXT,
    "removalReason" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "patient_devices_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "operation_theatres_code_key" ON "operation_theatres"("code");

-- CreateIndex
CREATE UNIQUE INDEX "surgeries_surgeryNumber_key" ON "surgeries"("surgeryNumber");

-- CreateIndex
CREATE INDEX "surgeries_theatreId_scheduledStart_idx" ON "surgeries"("theatreId", "scheduledStart");

-- CreateIndex
CREATE INDEX "surgeries_admissionId_idx" ON "surgeries"("admissionId");

-- CreateIndex
CREATE INDEX "surgeries_patientId_idx" ON "surgeries"("patientId");

-- CreateIndex
CREATE INDEX "surgeries_status_idx" ON "surgeries"("status");

-- CreateIndex
CREATE INDEX "surgery_events_surgeryId_at_idx" ON "surgery_events"("surgeryId", "at");

-- CreateIndex
CREATE INDEX "icu_observations_admissionId_recordedAt_idx" ON "icu_observations"("admissionId", "recordedAt");

-- CreateIndex
CREATE INDEX "fluid_balance_entries_admissionId_at_idx" ON "fluid_balance_entries"("admissionId", "at");

-- CreateIndex
CREATE INDEX "patient_devices_admissionId_idx" ON "patient_devices"("admissionId");

-- AddForeignKey
ALTER TABLE "surgeries" ADD CONSTRAINT "surgeries_patientId_fkey" FOREIGN KEY ("patientId") REFERENCES "patients"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "surgeries" ADD CONSTRAINT "surgeries_theatreId_fkey" FOREIGN KEY ("theatreId") REFERENCES "operation_theatres"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "surgeries" ADD CONSTRAINT "surgeries_procedureId_fkey" FOREIGN KEY ("procedureId") REFERENCES "procedures_master"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "surgery_events" ADD CONSTRAINT "surgery_events_surgeryId_fkey" FOREIGN KEY ("surgeryId") REFERENCES "surgeries"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "icu_observations" ADD CONSTRAINT "icu_observations_patientId_fkey" FOREIGN KEY ("patientId") REFERENCES "patients"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fluid_balance_entries" ADD CONSTRAINT "fluid_balance_entries_patientId_fkey" FOREIGN KEY ("patientId") REFERENCES "patients"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "patient_devices" ADD CONSTRAINT "patient_devices_patientId_fkey" FOREIGN KEY ("patientId") REFERENCES "patients"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- Numbering
CREATE SEQUENCE IF NOT EXISTS surgery_number_seq;

-- Integrity
ALTER TABLE "surgeries"
  ADD CONSTRAINT "surgeries_status_check" CHECK ("status" IN ('SCHEDULED','IN_THEATRE','IN_RECOVERY','COMPLETED','CANCELLED')),
  ADD CONSTRAINT "surgeries_side_check" CHECK ("side" IN ('LEFT','RIGHT','BILATERAL','NA')),
  ADD CONSTRAINT "surgeries_priority_check" CHECK ("priority" IN ('ELECTIVE','URGENT','EMERGENCY')),
  ADD CONSTRAINT "surgeries_window_check" CHECK ("scheduledEnd" > "scheduledStart"),
  ADD CONSTRAINT "surgeries_asa_check" CHECK ("asaGrade" IS NULL OR "asaGrade" BETWEEN 1 AND 6),
  ADD CONSTRAINT "surgeries_aldrete_check" CHECK ("aldreteScore" IS NULL OR "aldreteScore" BETWEEN 0 AND 10);
-- One patient on the table per theatre, and a patient in only one operation at a time.
CREATE UNIQUE INDEX "surgeries_one_in_theatre" ON "surgeries"("theatreId") WHERE "status" = 'IN_THEATRE';
CREATE UNIQUE INDEX "surgeries_one_active_per_patient" ON "surgeries"("patientId") WHERE "status" IN ('IN_THEATRE','IN_RECOVERY');

ALTER TABLE "icu_observations"
  ADD CONSTRAINT "icu_obs_gcs_check" CHECK (("gcsEye" IS NULL OR "gcsEye" BETWEEN 1 AND 4) AND ("gcsVerbal" IS NULL OR "gcsVerbal" BETWEEN 1 AND 5) AND ("gcsMotor" IS NULL OR "gcsMotor" BETWEEN 1 AND 6)),
  ADD CONSTRAINT "icu_obs_spo2_check" CHECK ("spo2" IS NULL OR "spo2" BETWEEN 0 AND 100),
  ADD CONSTRAINT "icu_obs_fio2_check" CHECK ("fio2" IS NULL OR "fio2" BETWEEN 21 AND 100),
  ADD CONSTRAINT "icu_obs_rass_check" CHECK ("rass" IS NULL OR "rass" BETWEEN -5 AND 4);

ALTER TABLE "fluid_balance_entries"
  ADD CONSTRAINT "fluid_direction_check" CHECK ("direction" IN ('IN','OUT')),
  ADD CONSTRAINT "fluid_volume_check" CHECK ("volumeMl" > 0 AND "volumeMl" <= 20000);

-- Only one endotracheal tube in place at a time.
CREATE UNIQUE INDEX "patient_devices_one_ett" ON "patient_devices"("admissionId") WHERE "type" = 'ENDOTRACHEAL_TUBE' AND "removedAt" IS NULL;
