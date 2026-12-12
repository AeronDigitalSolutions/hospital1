-- DropIndex
DROP INDEX "appointments_doctorId_idx";

-- AlterTable
ALTER TABLE "appointments" ADD COLUMN     "bookedById" TEXT,
ADD COLUMN     "cancelReason" TEXT,
ADD COLUMN     "cancelledAt" TIMESTAMP(3),
ADD COLUMN     "checkedInAt" TIMESTAMP(3),
ADD COLUMN     "completedAt" TIMESTAMP(3),
ADD COLUMN     "consultationStartedAt" TIMESTAMP(3),
ADD COLUMN     "slotStart" TIMESTAMP(3) NOT NULL,
ADD COLUMN     "source" TEXT NOT NULL DEFAULT 'DESK',
ALTER COLUMN "appointmentDate" SET DATA TYPE DATE;

-- AlterTable
ALTER TABLE "staff_profiles" ADD COLUMN     "displayName" TEXT;

-- CreateTable
CREATE TABLE "doctor_schedules" (
    "id" TEXT NOT NULL,
    "doctorProfileId" TEXT NOT NULL,
    "dayOfWeek" INTEGER NOT NULL,
    "startTime" TEXT NOT NULL,
    "endTime" TEXT NOT NULL,
    "slotMinutes" INTEGER NOT NULL DEFAULT 15,
    "patientsPerSlot" INTEGER NOT NULL DEFAULT 1,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "doctor_schedules_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "doctor_leaves" (
    "id" TEXT NOT NULL,
    "doctorProfileId" TEXT NOT NULL,
    "date" DATE NOT NULL,
    "reason" TEXT,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "doctor_leaves_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "otp_challenges" (
    "id" TEXT NOT NULL,
    "phone" TEXT NOT NULL,
    "purpose" TEXT NOT NULL DEFAULT 'PATIENT_LOGIN',
    "codeHash" TEXT NOT NULL,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "consumedAt" TIMESTAMP(3),
    "ipAddress" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "otp_challenges_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "doctor_schedules_doctorProfileId_dayOfWeek_idx" ON "doctor_schedules"("doctorProfileId", "dayOfWeek");

-- CreateIndex
CREATE UNIQUE INDEX "doctor_leaves_doctorProfileId_date_key" ON "doctor_leaves"("doctorProfileId", "date");

-- CreateIndex
CREATE INDEX "otp_challenges_phone_createdAt_idx" ON "otp_challenges"("phone", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "appointments_encounterId_key" ON "appointments"("encounterId");

-- CreateIndex
CREATE INDEX "appointments_doctorId_appointmentDate_idx" ON "appointments"("doctorId", "appointmentDate");

-- CreateIndex
CREATE UNIQUE INDEX "appointments_doctorId_appointmentDate_tokenNumber_key" ON "appointments"("doctorId", "appointmentDate", "tokenNumber");

-- AddForeignKey
ALTER TABLE "appointments" ADD CONSTRAINT "appointments_doctorId_fkey" FOREIGN KEY ("doctorId") REFERENCES "doctor_profiles"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "doctor_schedules" ADD CONSTRAINT "doctor_schedules_doctorProfileId_fkey" FOREIGN KEY ("doctorProfileId") REFERENCES "doctor_profiles"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "doctor_leaves" ADD CONSTRAINT "doctor_leaves_doctorProfileId_fkey" FOREIGN KEY ("doctorProfileId") REFERENCES "doctor_profiles"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- Restart-safe, concurrency-safe numbering
CREATE SEQUENCE IF NOT EXISTS "appointment_number_seq" START WITH 1 INCREMENT BY 1;
CREATE SEQUENCE IF NOT EXISTS "prescription_number_seq" START WITH 1 INCREMENT BY 1;

-- A patient may hold only one active booking per doctor per day
CREATE UNIQUE INDEX IF NOT EXISTS "appointments_one_active_per_patient_doctor_day"
  ON "appointments" ("patientId", "doctorId", "appointmentDate")
  WHERE "status" NOT IN ('CANCELLED', 'NO_SHOW');

-- Existing installations: nurses record OPD vitals and see the queue.
INSERT INTO "role_permissions" ("id", "roleId", "permissionId", "assignedAt")
SELECT gen_random_uuid()::text, r."id", p."id", CURRENT_TIMESTAMP
FROM "roles" r JOIN "permissions" p ON p."code" IN ('OPD.ACCESS', 'APPOINTMENT.READ')
WHERE r."code" = 'NURSE'
ON CONFLICT ("roleId", "permissionId") DO NOTHING;
