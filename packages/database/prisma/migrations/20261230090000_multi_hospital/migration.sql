-- Multi-hospital: a hospital tag on every clinical/billing row, staff memberships,
-- Person (one per human) vs Patient (one registration per hospital), per-hospital settings,
-- and row-level security as a backstop to the application filter.


ALTER TABLE "hospital_organizations" ADD COLUMN     "abdmHfrId" TEXT,
ADD COLUMN     "abdmHipId" TEXT,
ADD COLUMN     "abdmHipName" TEXT,
ADD COLUMN     "abdmHiuId" TEXT,
ADD COLUMN     "abdmLockerId" TEXT,
ADD COLUMN     "city" TEXT,
ADD COLUMN     "district" TEXT,
ADD COLUMN     "logoUrl" TEXT,
ADD COLUMN     "paymentProvider" TEXT,
ADD COLUMN     "pincode" TEXT,
ADD COLUMN     "razorpayKeyId" TEXT,
ADD COLUMN     "razorpayKeySecretEnc" TEXT,
ADD COLUMN     "razorpayWebhookSecretEnc" TEXT,
ADD COLUMN     "shortName" TEXT,
ADD COLUMN     "smsAuthKeyEnc" TEXT,
ADD COLUMN     "smsProvider" TEXT,
ADD COLUMN     "smsSenderId" TEXT,
ADD COLUMN     "state" TEXT,
ADD COLUMN     "uhidPrefix" TEXT;

ALTER TABLE "sessions" ADD COLUMN "hospitalId" TEXT;

ALTER TABLE "users" ADD COLUMN "personId" TEXT;

CREATE TABLE "user_hospitals" (
    "userId" TEXT NOT NULL,
    "hospitalId" TEXT NOT NULL,
    "isDefault" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "user_hospitals_pkey" PRIMARY KEY ("userId","hospitalId")
);

CREATE TABLE "persons" (
    "id" TEXT NOT NULL,
    "firstName" TEXT NOT NULL,
    "middleName" TEXT,
    "lastName" TEXT NOT NULL,
    "gender" "Gender" NOT NULL,
    "dateOfBirth" TIMESTAMP(3) NOT NULL,
    "mobile" TEXT,
    "abhaNumber" TEXT,
    "abhaAddress" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "persons_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "persons_abhaNumber_key" ON "persons"("abhaNumber");
CREATE INDEX "persons_mobile_idx" ON "persons"("mobile");

CREATE INDEX "user_hospitals_hospitalId_idx" ON "user_hospitals"("hospitalId");

ALTER TABLE "user_hospitals" ADD CONSTRAINT "user_hospitals_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "user_hospitals" ADD CONSTRAINT "user_hospitals_hospitalId_fkey" FOREIGN KEY ("hospitalId") REFERENCES "hospital_organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "patients" DROP CONSTRAINT "patients_organizationId_fkey";
DROP INDEX "patients_organizationId_idx";
ALTER TABLE "patients" RENAME COLUMN "organizationId" TO "hospitalId";
ALTER TABLE "patients" ADD COLUMN "personId" TEXT;
CREATE INDEX "patients_hospitalId_idx" ON "patients"("hospitalId");
CREATE INDEX "patients_personId_idx" ON "patients"("personId");

-- Existing rows all belong to the one hospital this server ran until now.
CREATE TEMP TABLE _mh_home AS SELECT COALESCE((SELECT "id" FROM "hospital_organizations" ORDER BY "createdAt" LIMIT 1), 'UPUMS-MAIN') AS id;

ALTER TABLE "abdm_care_contexts" ADD COLUMN "hospitalId" TEXT;
UPDATE "abdm_care_contexts" SET "hospitalId" = (SELECT id FROM _mh_home);
ALTER TABLE "abdm_care_contexts" ALTER COLUMN "hospitalId" SET NOT NULL;

ALTER TABLE "abdm_consent_requests" ADD COLUMN "hospitalId" TEXT;
UPDATE "abdm_consent_requests" SET "hospitalId" = (SELECT id FROM _mh_home);
ALTER TABLE "abdm_consent_requests" ALTER COLUMN "hospitalId" SET NOT NULL;

ALTER TABLE "abdm_consents" ADD COLUMN "hospitalId" TEXT;
UPDATE "abdm_consents" SET "hospitalId" = (SELECT id FROM _mh_home);
ALTER TABLE "abdm_consents" ALTER COLUMN "hospitalId" SET NOT NULL;

ALTER TABLE "abdm_health_records" ADD COLUMN "hospitalId" TEXT;
UPDATE "abdm_health_records" SET "hospitalId" = (SELECT id FROM _mh_home);
ALTER TABLE "abdm_health_records" ALTER COLUMN "hospitalId" SET NOT NULL;

ALTER TABLE "abdm_link_requests" ADD COLUMN "hospitalId" TEXT;
UPDATE "abdm_link_requests" SET "hospitalId" = (SELECT id FROM _mh_home);
ALTER TABLE "abdm_link_requests" ALTER COLUMN "hospitalId" SET NOT NULL;

ALTER TABLE "abdm_share_requests" ADD COLUMN "hospitalId" TEXT;
UPDATE "abdm_share_requests" SET "hospitalId" = (SELECT id FROM _mh_home);
ALTER TABLE "abdm_share_requests" ALTER COLUMN "hospitalId" SET NOT NULL;

ALTER TABLE "abdm_subscriptions" ADD COLUMN "hospitalId" TEXT;
UPDATE "abdm_subscriptions" SET "hospitalId" = (SELECT id FROM _mh_home);
ALTER TABLE "abdm_subscriptions" ALTER COLUMN "hospitalId" SET NOT NULL;

ALTER TABLE "abha_sessions" ADD COLUMN "hospitalId" TEXT;
UPDATE "abha_sessions" SET "hospitalId" = (SELECT id FROM _mh_home);
ALTER TABLE "abha_sessions" ALTER COLUMN "hospitalId" SET NOT NULL;

ALTER TABLE "abha_verifications" ADD COLUMN "hospitalId" TEXT;
UPDATE "abha_verifications" SET "hospitalId" = (SELECT id FROM _mh_home);
ALTER TABLE "abha_verifications" ALTER COLUMN "hospitalId" SET NOT NULL;

ALTER TABLE "admission_deposits" ADD COLUMN "hospitalId" TEXT;
UPDATE "admission_deposits" SET "hospitalId" = (SELECT id FROM _mh_home);
ALTER TABLE "admission_deposits" ALTER COLUMN "hospitalId" SET NOT NULL;

ALTER TABLE "appointments" ADD COLUMN "hospitalId" TEXT;
UPDATE "appointments" SET "hospitalId" = (SELECT id FROM _mh_home);
ALTER TABLE "appointments" ALTER COLUMN "hospitalId" SET NOT NULL;

ALTER TABLE "bed_stays" ADD COLUMN "hospitalId" TEXT;
UPDATE "bed_stays" SET "hospitalId" = (SELECT id FROM _mh_home);
ALTER TABLE "bed_stays" ALTER COLUMN "hospitalId" SET NOT NULL;

ALTER TABLE "beds" ADD COLUMN "hospitalId" TEXT;
UPDATE "beds" SET "hospitalId" = (SELECT id FROM _mh_home);
ALTER TABLE "beds" ALTER COLUMN "hospitalId" SET NOT NULL;

ALTER TABLE "clinical_diagnoses" ADD COLUMN "hospitalId" TEXT;
UPDATE "clinical_diagnoses" SET "hospitalId" = (SELECT id FROM _mh_home);
ALTER TABLE "clinical_diagnoses" ALTER COLUMN "hospitalId" SET NOT NULL;

ALTER TABLE "clinical_notes" ADD COLUMN "hospitalId" TEXT;
UPDATE "clinical_notes" SET "hospitalId" = (SELECT id FROM _mh_home);
ALTER TABLE "clinical_notes" ALTER COLUMN "hospitalId" SET NOT NULL;

ALTER TABLE "clinical_prescriptions" ADD COLUMN "hospitalId" TEXT;
UPDATE "clinical_prescriptions" SET "hospitalId" = (SELECT id FROM _mh_home);
ALTER TABLE "clinical_prescriptions" ALTER COLUMN "hospitalId" SET NOT NULL;

ALTER TABLE "clinical_vitals" ADD COLUMN "hospitalId" TEXT;
UPDATE "clinical_vitals" SET "hospitalId" = (SELECT id FROM _mh_home);
ALTER TABLE "clinical_vitals" ALTER COLUMN "hospitalId" SET NOT NULL;

ALTER TABLE "discharge_summaries" ADD COLUMN "hospitalId" TEXT;
UPDATE "discharge_summaries" SET "hospitalId" = (SELECT id FROM _mh_home);
ALTER TABLE "discharge_summaries" ALTER COLUMN "hospitalId" SET NOT NULL;

ALTER TABLE "dispense_items" ADD COLUMN "hospitalId" TEXT;
UPDATE "dispense_items" SET "hospitalId" = (SELECT id FROM _mh_home);
ALTER TABLE "dispense_items" ALTER COLUMN "hospitalId" SET NOT NULL;

ALTER TABLE "doctor_leaves" ADD COLUMN "hospitalId" TEXT;
UPDATE "doctor_leaves" SET "hospitalId" = (SELECT id FROM _mh_home);
ALTER TABLE "doctor_leaves" ALTER COLUMN "hospitalId" SET NOT NULL;

ALTER TABLE "doctor_schedules" ADD COLUMN "hospitalId" TEXT;
UPDATE "doctor_schedules" SET "hospitalId" = (SELECT id FROM _mh_home);
ALTER TABLE "doctor_schedules" ALTER COLUMN "hospitalId" SET NOT NULL;

ALTER TABLE "emergency_case_events" ADD COLUMN "hospitalId" TEXT;
UPDATE "emergency_case_events" SET "hospitalId" = (SELECT id FROM _mh_home);
ALTER TABLE "emergency_case_events" ALTER COLUMN "hospitalId" SET NOT NULL;

ALTER TABLE "emergency_cases" ADD COLUMN "hospitalId" TEXT;
UPDATE "emergency_cases" SET "hospitalId" = (SELECT id FROM _mh_home);
ALTER TABLE "emergency_cases" ALTER COLUMN "hospitalId" SET NOT NULL;

ALTER TABLE "emergency_contacts" ADD COLUMN "hospitalId" TEXT;
UPDATE "emergency_contacts" SET "hospitalId" = (SELECT id FROM _mh_home);
ALTER TABLE "emergency_contacts" ALTER COLUMN "hospitalId" SET NOT NULL;

ALTER TABLE "encounters" ADD COLUMN "hospitalId" TEXT;
UPDATE "encounters" SET "hospitalId" = (SELECT id FROM _mh_home);
ALTER TABLE "encounters" ALTER COLUMN "hospitalId" SET NOT NULL;

ALTER TABLE "fluid_balance_entries" ADD COLUMN "hospitalId" TEXT;
UPDATE "fluid_balance_entries" SET "hospitalId" = (SELECT id FROM _mh_home);
ALTER TABLE "fluid_balance_entries" ALTER COLUMN "hospitalId" SET NOT NULL;

ALTER TABLE "icu_observations" ADD COLUMN "hospitalId" TEXT;
UPDATE "icu_observations" SET "hospitalId" = (SELECT id FROM _mh_home);
ALTER TABLE "icu_observations" ALTER COLUMN "hospitalId" SET NOT NULL;

ALTER TABLE "inpatient_admissions" ADD COLUMN "hospitalId" TEXT;
UPDATE "inpatient_admissions" SET "hospitalId" = (SELECT id FROM _mh_home);
ALTER TABLE "inpatient_admissions" ALTER COLUMN "hospitalId" SET NOT NULL;

ALTER TABLE "integration_messages" ADD COLUMN "hospitalId" TEXT;
UPDATE "integration_messages" SET "hospitalId" = (SELECT id FROM _mh_home);
ALTER TABLE "integration_messages" ALTER COLUMN "hospitalId" SET NOT NULL;

ALTER TABLE "invoice_items" ADD COLUMN "hospitalId" TEXT;
UPDATE "invoice_items" SET "hospitalId" = (SELECT id FROM _mh_home);
ALTER TABLE "invoice_items" ALTER COLUMN "hospitalId" SET NOT NULL;

ALTER TABLE "invoices" ADD COLUMN "hospitalId" TEXT;
UPDATE "invoices" SET "hospitalId" = (SELECT id FROM _mh_home);
ALTER TABLE "invoices" ALTER COLUMN "hospitalId" SET NOT NULL;

ALTER TABLE "lab_order_items" ADD COLUMN "hospitalId" TEXT;
UPDATE "lab_order_items" SET "hospitalId" = (SELECT id FROM _mh_home);
ALTER TABLE "lab_order_items" ALTER COLUMN "hospitalId" SET NOT NULL;

ALTER TABLE "lab_orders" ADD COLUMN "hospitalId" TEXT;
UPDATE "lab_orders" SET "hospitalId" = (SELECT id FROM _mh_home);
ALTER TABLE "lab_orders" ALTER COLUMN "hospitalId" SET NOT NULL;

ALTER TABLE "lab_results" ADD COLUMN "hospitalId" TEXT;
UPDATE "lab_results" SET "hospitalId" = (SELECT id FROM _mh_home);
ALTER TABLE "lab_results" ALTER COLUMN "hospitalId" SET NOT NULL;

ALTER TABLE "medication_administrations" ADD COLUMN "hospitalId" TEXT;
UPDATE "medication_administrations" SET "hospitalId" = (SELECT id FROM _mh_home);
ALTER TABLE "medication_administrations" ALTER COLUMN "hospitalId" SET NOT NULL;

ALTER TABLE "notifications" ADD COLUMN "hospitalId" TEXT;
UPDATE "notifications" SET "hospitalId" = (SELECT id FROM _mh_home);
ALTER TABLE "notifications" ALTER COLUMN "hospitalId" SET NOT NULL;

ALTER TABLE "online_payment_attempts" ADD COLUMN "hospitalId" TEXT;
UPDATE "online_payment_attempts" SET "hospitalId" = (SELECT id FROM _mh_home);
ALTER TABLE "online_payment_attempts" ALTER COLUMN "hospitalId" SET NOT NULL;

ALTER TABLE "operation_theatres" ADD COLUMN "hospitalId" TEXT;
UPDATE "operation_theatres" SET "hospitalId" = (SELECT id FROM _mh_home);
ALTER TABLE "operation_theatres" ALTER COLUMN "hospitalId" SET NOT NULL;

ALTER TABLE "patient_addresses" ADD COLUMN "hospitalId" TEXT;
UPDATE "patient_addresses" SET "hospitalId" = (SELECT id FROM _mh_home);
ALTER TABLE "patient_addresses" ALTER COLUMN "hospitalId" SET NOT NULL;

ALTER TABLE "patient_allergies" ADD COLUMN "hospitalId" TEXT;
UPDATE "patient_allergies" SET "hospitalId" = (SELECT id FROM _mh_home);
ALTER TABLE "patient_allergies" ALTER COLUMN "hospitalId" SET NOT NULL;

ALTER TABLE "patient_conditions" ADD COLUMN "hospitalId" TEXT;
UPDATE "patient_conditions" SET "hospitalId" = (SELECT id FROM _mh_home);
ALTER TABLE "patient_conditions" ALTER COLUMN "hospitalId" SET NOT NULL;

ALTER TABLE "patient_consents" ADD COLUMN "hospitalId" TEXT;
UPDATE "patient_consents" SET "hospitalId" = (SELECT id FROM _mh_home);
ALTER TABLE "patient_consents" ALTER COLUMN "hospitalId" SET NOT NULL;

ALTER TABLE "patient_contacts" ADD COLUMN "hospitalId" TEXT;
UPDATE "patient_contacts" SET "hospitalId" = (SELECT id FROM _mh_home);
ALTER TABLE "patient_contacts" ALTER COLUMN "hospitalId" SET NOT NULL;

ALTER TABLE "patient_devices" ADD COLUMN "hospitalId" TEXT;
UPDATE "patient_devices" SET "hospitalId" = (SELECT id FROM _mh_home);
ALTER TABLE "patient_devices" ALTER COLUMN "hospitalId" SET NOT NULL;

ALTER TABLE "patient_identifiers" ADD COLUMN "hospitalId" TEXT;
UPDATE "patient_identifiers" SET "hospitalId" = (SELECT id FROM _mh_home);
ALTER TABLE "patient_identifiers" ALTER COLUMN "hospitalId" SET NOT NULL;

ALTER TABLE "patient_insurances" ADD COLUMN "hospitalId" TEXT;
UPDATE "patient_insurances" SET "hospitalId" = (SELECT id FROM _mh_home);
ALTER TABLE "patient_insurances" ALTER COLUMN "hospitalId" SET NOT NULL;

ALTER TABLE "patient_medications" ADD COLUMN "hospitalId" TEXT;
UPDATE "patient_medications" SET "hospitalId" = (SELECT id FROM _mh_home);
ALTER TABLE "patient_medications" ALTER COLUMN "hospitalId" SET NOT NULL;

ALTER TABLE "payment_transactions" ADD COLUMN "hospitalId" TEXT;
UPDATE "payment_transactions" SET "hospitalId" = (SELECT id FROM _mh_home);
ALTER TABLE "payment_transactions" ALTER COLUMN "hospitalId" SET NOT NULL;

ALTER TABLE "pharmacy_dispenses" ADD COLUMN "hospitalId" TEXT;
UPDATE "pharmacy_dispenses" SET "hospitalId" = (SELECT id FROM _mh_home);
ALTER TABLE "pharmacy_dispenses" ALTER COLUMN "hospitalId" SET NOT NULL;

ALTER TABLE "phr_gateway_requests" ADD COLUMN "hospitalId" TEXT;
UPDATE "phr_gateway_requests" SET "hospitalId" = (SELECT id FROM _mh_home);
ALTER TABLE "phr_gateway_requests" ALTER COLUMN "hospitalId" SET NOT NULL;

ALTER TABLE "prescription_items" ADD COLUMN "hospitalId" TEXT;
UPDATE "prescription_items" SET "hospitalId" = (SELECT id FROM _mh_home);
ALTER TABLE "prescription_items" ALTER COLUMN "hospitalId" SET NOT NULL;

ALTER TABLE "radiology_orders" ADD COLUMN "hospitalId" TEXT;
UPDATE "radiology_orders" SET "hospitalId" = (SELECT id FROM _mh_home);
ALTER TABLE "radiology_orders" ALTER COLUMN "hospitalId" SET NOT NULL;

ALTER TABLE "rooms" ADD COLUMN "hospitalId" TEXT;
UPDATE "rooms" SET "hospitalId" = (SELECT id FROM _mh_home);
ALTER TABLE "rooms" ALTER COLUMN "hospitalId" SET NOT NULL;

ALTER TABLE "stock_batches" ADD COLUMN "hospitalId" TEXT;
UPDATE "stock_batches" SET "hospitalId" = (SELECT id FROM _mh_home);
ALTER TABLE "stock_batches" ALTER COLUMN "hospitalId" SET NOT NULL;

ALTER TABLE "stock_movements" ADD COLUMN "hospitalId" TEXT;
UPDATE "stock_movements" SET "hospitalId" = (SELECT id FROM _mh_home);
ALTER TABLE "stock_movements" ALTER COLUMN "hospitalId" SET NOT NULL;

ALTER TABLE "subdepartments" ADD COLUMN "hospitalId" TEXT;
UPDATE "subdepartments" SET "hospitalId" = (SELECT id FROM _mh_home);
ALTER TABLE "subdepartments" ALTER COLUMN "hospitalId" SET NOT NULL;

ALTER TABLE "surgeries" ADD COLUMN "hospitalId" TEXT;
UPDATE "surgeries" SET "hospitalId" = (SELECT id FROM _mh_home);
ALTER TABLE "surgeries" ALTER COLUMN "hospitalId" SET NOT NULL;

ALTER TABLE "surgery_events" ADD COLUMN "hospitalId" TEXT;
UPDATE "surgery_events" SET "hospitalId" = (SELECT id FROM _mh_home);
ALTER TABLE "surgery_events" ALTER COLUMN "hospitalId" SET NOT NULL;

ALTER TABLE "audit_events" ADD COLUMN "hospitalId" TEXT;
UPDATE "audit_events" SET "hospitalId" = (SELECT id FROM _mh_home);

ALTER TABLE "departments" ALTER COLUMN "hospitalId" DROP DEFAULT;
ALTER TABLE "wards" ALTER COLUMN "hospitalId" DROP DEFAULT;

ALTER TABLE "abdm_link_tokens" DROP CONSTRAINT "abdm_link_tokens_pkey";
ALTER TABLE "abdm_link_tokens" ADD COLUMN "hospitalId" TEXT;
UPDATE "abdm_link_tokens" SET "hospitalId" = (SELECT id FROM _mh_home);
ALTER TABLE "abdm_link_tokens" ALTER COLUMN "hospitalId" SET NOT NULL;
ALTER TABLE "abdm_link_tokens" ADD CONSTRAINT "abdm_link_tokens_pkey" PRIMARY KEY ("hospitalId", "abhaAddress");

DROP INDEX "beds_code_key";
CREATE UNIQUE INDEX "beds_hospitalId_code_key" ON "beds"("hospitalId", "code");

DROP INDEX "departments_code_key";
CREATE UNIQUE INDEX "departments_hospitalId_code_key" ON "departments"("hospitalId", "code");

DROP INDEX "operation_theatres_code_key";
CREATE UNIQUE INDEX "operation_theatres_hospitalId_code_key" ON "operation_theatres"("hospitalId", "code");

DROP INDEX "rooms_code_key";
CREATE UNIQUE INDEX "rooms_hospitalId_code_key" ON "rooms"("hospitalId", "code");

DROP INDEX "subdepartments_code_key";
CREATE UNIQUE INDEX "subdepartments_hospitalId_code_key" ON "subdepartments"("hospitalId", "code");

DROP INDEX "wards_code_key";
CREATE UNIQUE INDEX "wards_hospitalId_code_key" ON "wards"("hospitalId", "code");
CREATE INDEX "wards_hospitalId_idx" ON "wards"("hospitalId");

CREATE UNIQUE INDEX "hospital_organizations_uhidPrefix_key" ON "hospital_organizations"("uhidPrefix");
CREATE UNIQUE INDEX "hospital_organizations_abdmHipId_key" ON "hospital_organizations"("abdmHipId");
CREATE UNIQUE INDEX "hospital_organizations_abdmHiuId_key" ON "hospital_organizations"("abdmHiuId");

CREATE INDEX "abdm_care_contexts_hospitalId_idx" ON "abdm_care_contexts"("hospitalId");

CREATE INDEX "abdm_consent_requests_hospitalId_idx" ON "abdm_consent_requests"("hospitalId");

CREATE INDEX "abdm_consents_hospitalId_idx" ON "abdm_consents"("hospitalId");

CREATE INDEX "abdm_health_records_hospitalId_idx" ON "abdm_health_records"("hospitalId");

CREATE INDEX "abdm_link_requests_hospitalId_idx" ON "abdm_link_requests"("hospitalId");

CREATE INDEX "abdm_share_requests_hospitalId_idx" ON "abdm_share_requests"("hospitalId");

CREATE INDEX "abdm_subscriptions_hospitalId_idx" ON "abdm_subscriptions"("hospitalId");

CREATE INDEX "abha_sessions_hospitalId_idx" ON "abha_sessions"("hospitalId");

CREATE INDEX "abha_verifications_hospitalId_idx" ON "abha_verifications"("hospitalId");

CREATE INDEX "admission_deposits_hospitalId_idx" ON "admission_deposits"("hospitalId");

CREATE INDEX "appointments_hospitalId_idx" ON "appointments"("hospitalId");

CREATE INDEX "audit_events_hospitalId_idx" ON "audit_events"("hospitalId");

CREATE INDEX "bed_stays_hospitalId_idx" ON "bed_stays"("hospitalId");

CREATE INDEX "beds_hospitalId_idx" ON "beds"("hospitalId");

CREATE INDEX "clinical_diagnoses_hospitalId_idx" ON "clinical_diagnoses"("hospitalId");

CREATE INDEX "clinical_notes_hospitalId_idx" ON "clinical_notes"("hospitalId");

CREATE INDEX "clinical_prescriptions_hospitalId_idx" ON "clinical_prescriptions"("hospitalId");

CREATE INDEX "clinical_vitals_hospitalId_idx" ON "clinical_vitals"("hospitalId");

CREATE INDEX "discharge_summaries_hospitalId_idx" ON "discharge_summaries"("hospitalId");

CREATE INDEX "dispense_items_hospitalId_idx" ON "dispense_items"("hospitalId");

CREATE INDEX "doctor_leaves_hospitalId_idx" ON "doctor_leaves"("hospitalId");

CREATE INDEX "doctor_schedules_hospitalId_idx" ON "doctor_schedules"("hospitalId");

CREATE INDEX "emergency_case_events_hospitalId_idx" ON "emergency_case_events"("hospitalId");

CREATE INDEX "emergency_cases_hospitalId_idx" ON "emergency_cases"("hospitalId");

CREATE INDEX "emergency_contacts_hospitalId_idx" ON "emergency_contacts"("hospitalId");

CREATE INDEX "encounters_hospitalId_idx" ON "encounters"("hospitalId");

CREATE INDEX "fluid_balance_entries_hospitalId_idx" ON "fluid_balance_entries"("hospitalId");

CREATE INDEX "icu_observations_hospitalId_idx" ON "icu_observations"("hospitalId");

CREATE INDEX "inpatient_admissions_hospitalId_idx" ON "inpatient_admissions"("hospitalId");

CREATE INDEX "integration_messages_hospitalId_idx" ON "integration_messages"("hospitalId");

CREATE INDEX "invoice_items_hospitalId_idx" ON "invoice_items"("hospitalId");

CREATE INDEX "invoices_hospitalId_idx" ON "invoices"("hospitalId");

CREATE INDEX "lab_order_items_hospitalId_idx" ON "lab_order_items"("hospitalId");

CREATE INDEX "lab_orders_hospitalId_idx" ON "lab_orders"("hospitalId");

CREATE INDEX "lab_results_hospitalId_idx" ON "lab_results"("hospitalId");

CREATE INDEX "medication_administrations_hospitalId_idx" ON "medication_administrations"("hospitalId");

CREATE INDEX "notifications_hospitalId_idx" ON "notifications"("hospitalId");

CREATE INDEX "online_payment_attempts_hospitalId_idx" ON "online_payment_attempts"("hospitalId");

CREATE INDEX "operation_theatres_hospitalId_idx" ON "operation_theatres"("hospitalId");

CREATE INDEX "patient_addresses_hospitalId_idx" ON "patient_addresses"("hospitalId");

CREATE INDEX "patient_allergies_hospitalId_idx" ON "patient_allergies"("hospitalId");

CREATE INDEX "patient_conditions_hospitalId_idx" ON "patient_conditions"("hospitalId");

CREATE INDEX "patient_consents_hospitalId_idx" ON "patient_consents"("hospitalId");

CREATE INDEX "patient_contacts_hospitalId_idx" ON "patient_contacts"("hospitalId");

CREATE INDEX "patient_devices_hospitalId_idx" ON "patient_devices"("hospitalId");

CREATE INDEX "patient_identifiers_hospitalId_idx" ON "patient_identifiers"("hospitalId");

CREATE INDEX "patient_insurances_hospitalId_idx" ON "patient_insurances"("hospitalId");

CREATE INDEX "patient_medications_hospitalId_idx" ON "patient_medications"("hospitalId");

CREATE INDEX "payment_transactions_hospitalId_idx" ON "payment_transactions"("hospitalId");

CREATE INDEX "pharmacy_dispenses_hospitalId_idx" ON "pharmacy_dispenses"("hospitalId");

CREATE INDEX "phr_gateway_requests_hospitalId_idx" ON "phr_gateway_requests"("hospitalId");

CREATE INDEX "prescription_items_hospitalId_idx" ON "prescription_items"("hospitalId");

CREATE INDEX "radiology_orders_hospitalId_idx" ON "radiology_orders"("hospitalId");

CREATE INDEX "rooms_hospitalId_idx" ON "rooms"("hospitalId");

CREATE INDEX "stock_batches_hospitalId_idx" ON "stock_batches"("hospitalId");

CREATE INDEX "stock_movements_hospitalId_idx" ON "stock_movements"("hospitalId");

CREATE INDEX "subdepartments_hospitalId_idx" ON "subdepartments"("hospitalId");

CREATE INDEX "surgeries_hospitalId_idx" ON "surgeries"("hospitalId");

CREATE INDEX "surgery_events_hospitalId_idx" ON "surgery_events"("hospitalId");

-- One Person per existing registration. Matching people across hospitals happens later, only on
-- an ABHA number or a verified mobile, never on name alone.
INSERT INTO "persons" ("id","firstName","middleName","lastName","gender","dateOfBirth","mobile","abhaNumber","createdAt","updatedAt")
SELECT 'psn-' || p."id", p."firstName", p."middleName", p."lastName", p."gender", p."dateOfBirth",
       (SELECT right(regexp_replace(c."value", '\D', '', 'g'), 10) FROM "patient_contacts" c
         WHERE c."patientId" = p."id" AND c."type" = 'PHONE' ORDER BY c."isPrimary" DESC, c."createdAt" LIMIT 1),
       (SELECT regexp_replace(i."value", '\D', '', 'g') FROM "patient_identifiers" i WHERE i."patientId" = p."id" AND i."type" = 'ABHA_NUMBER' LIMIT 1),
       p."createdAt", now()
FROM "patients" p;
UPDATE "patients" SET "personId" = 'psn-' || "id";
UPDATE "users" u SET "personId" = p."personId" FROM "patients" p WHERE u."patientId" = p."id";
ALTER TABLE "patients" ADD CONSTRAINT "patients_personId_fkey" FOREIGN KEY ("personId") REFERENCES "persons"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "users" ADD CONSTRAINT "users_personId_fkey" FOREIGN KEY ("personId") REFERENCES "persons"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Staff keep access to the hospital they belonged to.
INSERT INTO "user_hospitals" ("userId","hospitalId","isDefault")
SELECT u."id", u."organizationId", true FROM "users" u
WHERE u."patientId" IS NULL AND EXISTS (SELECT 1 FROM "hospital_organizations" h WHERE h."id" = u."organizationId");

-- Uniques that must be per hospital: the same ABHA number is registered at every hospital the
-- person visits, and Scan & Share token numbers restart daily at each hospital.
DROP INDEX "patient_identifiers_type_value_key";
CREATE UNIQUE INDEX "patient_identifiers_hospitalId_type_value_key" ON "patient_identifiers"("hospitalId", "type", "value");
DROP INDEX "abdm_share_requests_tokenDate_tokenNumber_key";
CREATE UNIQUE INDEX "abdm_share_requests_hospitalId_tokenDate_tokenNumber_key" ON "abdm_share_requests"("hospitalId", "tokenDate", "tokenNumber");

DROP TABLE _mh_home;

-- Row-level security: a backstop under the application's own filter. The API sets
-- app.hospital_id (transaction-local) for every query made on behalf of a hospital; rows of other
-- hospitals are then invisible and cannot be written. Background work with no hospital set
-- (migrations, seeding, the integration worker) is not restricted.

ALTER TABLE "abdm_care_contexts" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "abdm_care_contexts" FORCE ROW LEVEL SECURITY;
CREATE POLICY "hospital_isolation" ON "abdm_care_contexts"
  USING (COALESCE(current_setting('app.hospital_id', true), '') = '' OR "hospitalId" = current_setting('app.hospital_id', true))
  WITH CHECK (COALESCE(current_setting('app.hospital_id', true), '') = '' OR "hospitalId" = current_setting('app.hospital_id', true));

ALTER TABLE "abdm_consent_requests" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "abdm_consent_requests" FORCE ROW LEVEL SECURITY;
CREATE POLICY "hospital_isolation" ON "abdm_consent_requests"
  USING (COALESCE(current_setting('app.hospital_id', true), '') = '' OR "hospitalId" = current_setting('app.hospital_id', true))
  WITH CHECK (COALESCE(current_setting('app.hospital_id', true), '') = '' OR "hospitalId" = current_setting('app.hospital_id', true));

ALTER TABLE "abdm_consents" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "abdm_consents" FORCE ROW LEVEL SECURITY;
CREATE POLICY "hospital_isolation" ON "abdm_consents"
  USING (COALESCE(current_setting('app.hospital_id', true), '') = '' OR "hospitalId" = current_setting('app.hospital_id', true))
  WITH CHECK (COALESCE(current_setting('app.hospital_id', true), '') = '' OR "hospitalId" = current_setting('app.hospital_id', true));

ALTER TABLE "abdm_health_records" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "abdm_health_records" FORCE ROW LEVEL SECURITY;
CREATE POLICY "hospital_isolation" ON "abdm_health_records"
  USING (COALESCE(current_setting('app.hospital_id', true), '') = '' OR "hospitalId" = current_setting('app.hospital_id', true))
  WITH CHECK (COALESCE(current_setting('app.hospital_id', true), '') = '' OR "hospitalId" = current_setting('app.hospital_id', true));

ALTER TABLE "abdm_link_requests" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "abdm_link_requests" FORCE ROW LEVEL SECURITY;
CREATE POLICY "hospital_isolation" ON "abdm_link_requests"
  USING (COALESCE(current_setting('app.hospital_id', true), '') = '' OR "hospitalId" = current_setting('app.hospital_id', true))
  WITH CHECK (COALESCE(current_setting('app.hospital_id', true), '') = '' OR "hospitalId" = current_setting('app.hospital_id', true));

ALTER TABLE "abdm_link_tokens" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "abdm_link_tokens" FORCE ROW LEVEL SECURITY;
CREATE POLICY "hospital_isolation" ON "abdm_link_tokens"
  USING (COALESCE(current_setting('app.hospital_id', true), '') = '' OR "hospitalId" = current_setting('app.hospital_id', true))
  WITH CHECK (COALESCE(current_setting('app.hospital_id', true), '') = '' OR "hospitalId" = current_setting('app.hospital_id', true));

ALTER TABLE "abdm_share_requests" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "abdm_share_requests" FORCE ROW LEVEL SECURITY;
CREATE POLICY "hospital_isolation" ON "abdm_share_requests"
  USING (COALESCE(current_setting('app.hospital_id', true), '') = '' OR "hospitalId" = current_setting('app.hospital_id', true))
  WITH CHECK (COALESCE(current_setting('app.hospital_id', true), '') = '' OR "hospitalId" = current_setting('app.hospital_id', true));

ALTER TABLE "abdm_subscriptions" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "abdm_subscriptions" FORCE ROW LEVEL SECURITY;
CREATE POLICY "hospital_isolation" ON "abdm_subscriptions"
  USING (COALESCE(current_setting('app.hospital_id', true), '') = '' OR "hospitalId" = current_setting('app.hospital_id', true))
  WITH CHECK (COALESCE(current_setting('app.hospital_id', true), '') = '' OR "hospitalId" = current_setting('app.hospital_id', true));

ALTER TABLE "abha_sessions" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "abha_sessions" FORCE ROW LEVEL SECURITY;
CREATE POLICY "hospital_isolation" ON "abha_sessions"
  USING (COALESCE(current_setting('app.hospital_id', true), '') = '' OR "hospitalId" = current_setting('app.hospital_id', true))
  WITH CHECK (COALESCE(current_setting('app.hospital_id', true), '') = '' OR "hospitalId" = current_setting('app.hospital_id', true));

ALTER TABLE "abha_verifications" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "abha_verifications" FORCE ROW LEVEL SECURITY;
CREATE POLICY "hospital_isolation" ON "abha_verifications"
  USING (COALESCE(current_setting('app.hospital_id', true), '') = '' OR "hospitalId" = current_setting('app.hospital_id', true))
  WITH CHECK (COALESCE(current_setting('app.hospital_id', true), '') = '' OR "hospitalId" = current_setting('app.hospital_id', true));

ALTER TABLE "admission_deposits" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "admission_deposits" FORCE ROW LEVEL SECURITY;
CREATE POLICY "hospital_isolation" ON "admission_deposits"
  USING (COALESCE(current_setting('app.hospital_id', true), '') = '' OR "hospitalId" = current_setting('app.hospital_id', true))
  WITH CHECK (COALESCE(current_setting('app.hospital_id', true), '') = '' OR "hospitalId" = current_setting('app.hospital_id', true));

ALTER TABLE "appointments" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "appointments" FORCE ROW LEVEL SECURITY;
CREATE POLICY "hospital_isolation" ON "appointments"
  USING (COALESCE(current_setting('app.hospital_id', true), '') = '' OR "hospitalId" = current_setting('app.hospital_id', true))
  WITH CHECK (COALESCE(current_setting('app.hospital_id', true), '') = '' OR "hospitalId" = current_setting('app.hospital_id', true));

ALTER TABLE "audit_events" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "audit_events" FORCE ROW LEVEL SECURITY;
CREATE POLICY "hospital_isolation" ON "audit_events"
  USING (COALESCE(current_setting('app.hospital_id', true), '') = '' OR "hospitalId" = current_setting('app.hospital_id', true))
  WITH CHECK (COALESCE(current_setting('app.hospital_id', true), '') = '' OR "hospitalId" = current_setting('app.hospital_id', true));

ALTER TABLE "bed_stays" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "bed_stays" FORCE ROW LEVEL SECURITY;
CREATE POLICY "hospital_isolation" ON "bed_stays"
  USING (COALESCE(current_setting('app.hospital_id', true), '') = '' OR "hospitalId" = current_setting('app.hospital_id', true))
  WITH CHECK (COALESCE(current_setting('app.hospital_id', true), '') = '' OR "hospitalId" = current_setting('app.hospital_id', true));

ALTER TABLE "beds" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "beds" FORCE ROW LEVEL SECURITY;
CREATE POLICY "hospital_isolation" ON "beds"
  USING (COALESCE(current_setting('app.hospital_id', true), '') = '' OR "hospitalId" = current_setting('app.hospital_id', true))
  WITH CHECK (COALESCE(current_setting('app.hospital_id', true), '') = '' OR "hospitalId" = current_setting('app.hospital_id', true));

ALTER TABLE "clinical_diagnoses" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "clinical_diagnoses" FORCE ROW LEVEL SECURITY;
CREATE POLICY "hospital_isolation" ON "clinical_diagnoses"
  USING (COALESCE(current_setting('app.hospital_id', true), '') = '' OR "hospitalId" = current_setting('app.hospital_id', true))
  WITH CHECK (COALESCE(current_setting('app.hospital_id', true), '') = '' OR "hospitalId" = current_setting('app.hospital_id', true));

ALTER TABLE "clinical_notes" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "clinical_notes" FORCE ROW LEVEL SECURITY;
CREATE POLICY "hospital_isolation" ON "clinical_notes"
  USING (COALESCE(current_setting('app.hospital_id', true), '') = '' OR "hospitalId" = current_setting('app.hospital_id', true))
  WITH CHECK (COALESCE(current_setting('app.hospital_id', true), '') = '' OR "hospitalId" = current_setting('app.hospital_id', true));

ALTER TABLE "clinical_prescriptions" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "clinical_prescriptions" FORCE ROW LEVEL SECURITY;
CREATE POLICY "hospital_isolation" ON "clinical_prescriptions"
  USING (COALESCE(current_setting('app.hospital_id', true), '') = '' OR "hospitalId" = current_setting('app.hospital_id', true))
  WITH CHECK (COALESCE(current_setting('app.hospital_id', true), '') = '' OR "hospitalId" = current_setting('app.hospital_id', true));

ALTER TABLE "clinical_vitals" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "clinical_vitals" FORCE ROW LEVEL SECURITY;
CREATE POLICY "hospital_isolation" ON "clinical_vitals"
  USING (COALESCE(current_setting('app.hospital_id', true), '') = '' OR "hospitalId" = current_setting('app.hospital_id', true))
  WITH CHECK (COALESCE(current_setting('app.hospital_id', true), '') = '' OR "hospitalId" = current_setting('app.hospital_id', true));

ALTER TABLE "departments" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "departments" FORCE ROW LEVEL SECURITY;
CREATE POLICY "hospital_isolation" ON "departments"
  USING (COALESCE(current_setting('app.hospital_id', true), '') = '' OR "hospitalId" = current_setting('app.hospital_id', true))
  WITH CHECK (COALESCE(current_setting('app.hospital_id', true), '') = '' OR "hospitalId" = current_setting('app.hospital_id', true));

ALTER TABLE "discharge_summaries" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "discharge_summaries" FORCE ROW LEVEL SECURITY;
CREATE POLICY "hospital_isolation" ON "discharge_summaries"
  USING (COALESCE(current_setting('app.hospital_id', true), '') = '' OR "hospitalId" = current_setting('app.hospital_id', true))
  WITH CHECK (COALESCE(current_setting('app.hospital_id', true), '') = '' OR "hospitalId" = current_setting('app.hospital_id', true));

ALTER TABLE "dispense_items" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "dispense_items" FORCE ROW LEVEL SECURITY;
CREATE POLICY "hospital_isolation" ON "dispense_items"
  USING (COALESCE(current_setting('app.hospital_id', true), '') = '' OR "hospitalId" = current_setting('app.hospital_id', true))
  WITH CHECK (COALESCE(current_setting('app.hospital_id', true), '') = '' OR "hospitalId" = current_setting('app.hospital_id', true));

ALTER TABLE "doctor_leaves" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "doctor_leaves" FORCE ROW LEVEL SECURITY;
CREATE POLICY "hospital_isolation" ON "doctor_leaves"
  USING (COALESCE(current_setting('app.hospital_id', true), '') = '' OR "hospitalId" = current_setting('app.hospital_id', true))
  WITH CHECK (COALESCE(current_setting('app.hospital_id', true), '') = '' OR "hospitalId" = current_setting('app.hospital_id', true));

ALTER TABLE "doctor_schedules" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "doctor_schedules" FORCE ROW LEVEL SECURITY;
CREATE POLICY "hospital_isolation" ON "doctor_schedules"
  USING (COALESCE(current_setting('app.hospital_id', true), '') = '' OR "hospitalId" = current_setting('app.hospital_id', true))
  WITH CHECK (COALESCE(current_setting('app.hospital_id', true), '') = '' OR "hospitalId" = current_setting('app.hospital_id', true));

ALTER TABLE "emergency_case_events" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "emergency_case_events" FORCE ROW LEVEL SECURITY;
CREATE POLICY "hospital_isolation" ON "emergency_case_events"
  USING (COALESCE(current_setting('app.hospital_id', true), '') = '' OR "hospitalId" = current_setting('app.hospital_id', true))
  WITH CHECK (COALESCE(current_setting('app.hospital_id', true), '') = '' OR "hospitalId" = current_setting('app.hospital_id', true));

ALTER TABLE "emergency_cases" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "emergency_cases" FORCE ROW LEVEL SECURITY;
CREATE POLICY "hospital_isolation" ON "emergency_cases"
  USING (COALESCE(current_setting('app.hospital_id', true), '') = '' OR "hospitalId" = current_setting('app.hospital_id', true))
  WITH CHECK (COALESCE(current_setting('app.hospital_id', true), '') = '' OR "hospitalId" = current_setting('app.hospital_id', true));

ALTER TABLE "emergency_contacts" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "emergency_contacts" FORCE ROW LEVEL SECURITY;
CREATE POLICY "hospital_isolation" ON "emergency_contacts"
  USING (COALESCE(current_setting('app.hospital_id', true), '') = '' OR "hospitalId" = current_setting('app.hospital_id', true))
  WITH CHECK (COALESCE(current_setting('app.hospital_id', true), '') = '' OR "hospitalId" = current_setting('app.hospital_id', true));

ALTER TABLE "encounters" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "encounters" FORCE ROW LEVEL SECURITY;
CREATE POLICY "hospital_isolation" ON "encounters"
  USING (COALESCE(current_setting('app.hospital_id', true), '') = '' OR "hospitalId" = current_setting('app.hospital_id', true))
  WITH CHECK (COALESCE(current_setting('app.hospital_id', true), '') = '' OR "hospitalId" = current_setting('app.hospital_id', true));

ALTER TABLE "fluid_balance_entries" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "fluid_balance_entries" FORCE ROW LEVEL SECURITY;
CREATE POLICY "hospital_isolation" ON "fluid_balance_entries"
  USING (COALESCE(current_setting('app.hospital_id', true), '') = '' OR "hospitalId" = current_setting('app.hospital_id', true))
  WITH CHECK (COALESCE(current_setting('app.hospital_id', true), '') = '' OR "hospitalId" = current_setting('app.hospital_id', true));

ALTER TABLE "icu_observations" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "icu_observations" FORCE ROW LEVEL SECURITY;
CREATE POLICY "hospital_isolation" ON "icu_observations"
  USING (COALESCE(current_setting('app.hospital_id', true), '') = '' OR "hospitalId" = current_setting('app.hospital_id', true))
  WITH CHECK (COALESCE(current_setting('app.hospital_id', true), '') = '' OR "hospitalId" = current_setting('app.hospital_id', true));

ALTER TABLE "inpatient_admissions" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "inpatient_admissions" FORCE ROW LEVEL SECURITY;
CREATE POLICY "hospital_isolation" ON "inpatient_admissions"
  USING (COALESCE(current_setting('app.hospital_id', true), '') = '' OR "hospitalId" = current_setting('app.hospital_id', true))
  WITH CHECK (COALESCE(current_setting('app.hospital_id', true), '') = '' OR "hospitalId" = current_setting('app.hospital_id', true));

ALTER TABLE "integration_messages" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "integration_messages" FORCE ROW LEVEL SECURITY;
CREATE POLICY "hospital_isolation" ON "integration_messages"
  USING (COALESCE(current_setting('app.hospital_id', true), '') = '' OR "hospitalId" = current_setting('app.hospital_id', true))
  WITH CHECK (COALESCE(current_setting('app.hospital_id', true), '') = '' OR "hospitalId" = current_setting('app.hospital_id', true));

ALTER TABLE "invoice_items" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "invoice_items" FORCE ROW LEVEL SECURITY;
CREATE POLICY "hospital_isolation" ON "invoice_items"
  USING (COALESCE(current_setting('app.hospital_id', true), '') = '' OR "hospitalId" = current_setting('app.hospital_id', true))
  WITH CHECK (COALESCE(current_setting('app.hospital_id', true), '') = '' OR "hospitalId" = current_setting('app.hospital_id', true));

ALTER TABLE "invoices" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "invoices" FORCE ROW LEVEL SECURITY;
CREATE POLICY "hospital_isolation" ON "invoices"
  USING (COALESCE(current_setting('app.hospital_id', true), '') = '' OR "hospitalId" = current_setting('app.hospital_id', true))
  WITH CHECK (COALESCE(current_setting('app.hospital_id', true), '') = '' OR "hospitalId" = current_setting('app.hospital_id', true));

ALTER TABLE "lab_order_items" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "lab_order_items" FORCE ROW LEVEL SECURITY;
CREATE POLICY "hospital_isolation" ON "lab_order_items"
  USING (COALESCE(current_setting('app.hospital_id', true), '') = '' OR "hospitalId" = current_setting('app.hospital_id', true))
  WITH CHECK (COALESCE(current_setting('app.hospital_id', true), '') = '' OR "hospitalId" = current_setting('app.hospital_id', true));

ALTER TABLE "lab_orders" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "lab_orders" FORCE ROW LEVEL SECURITY;
CREATE POLICY "hospital_isolation" ON "lab_orders"
  USING (COALESCE(current_setting('app.hospital_id', true), '') = '' OR "hospitalId" = current_setting('app.hospital_id', true))
  WITH CHECK (COALESCE(current_setting('app.hospital_id', true), '') = '' OR "hospitalId" = current_setting('app.hospital_id', true));

ALTER TABLE "lab_results" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "lab_results" FORCE ROW LEVEL SECURITY;
CREATE POLICY "hospital_isolation" ON "lab_results"
  USING (COALESCE(current_setting('app.hospital_id', true), '') = '' OR "hospitalId" = current_setting('app.hospital_id', true))
  WITH CHECK (COALESCE(current_setting('app.hospital_id', true), '') = '' OR "hospitalId" = current_setting('app.hospital_id', true));

ALTER TABLE "medication_administrations" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "medication_administrations" FORCE ROW LEVEL SECURITY;
CREATE POLICY "hospital_isolation" ON "medication_administrations"
  USING (COALESCE(current_setting('app.hospital_id', true), '') = '' OR "hospitalId" = current_setting('app.hospital_id', true))
  WITH CHECK (COALESCE(current_setting('app.hospital_id', true), '') = '' OR "hospitalId" = current_setting('app.hospital_id', true));

ALTER TABLE "notifications" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "notifications" FORCE ROW LEVEL SECURITY;
CREATE POLICY "hospital_isolation" ON "notifications"
  USING (COALESCE(current_setting('app.hospital_id', true), '') = '' OR "hospitalId" = current_setting('app.hospital_id', true))
  WITH CHECK (COALESCE(current_setting('app.hospital_id', true), '') = '' OR "hospitalId" = current_setting('app.hospital_id', true));

ALTER TABLE "online_payment_attempts" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "online_payment_attempts" FORCE ROW LEVEL SECURITY;
CREATE POLICY "hospital_isolation" ON "online_payment_attempts"
  USING (COALESCE(current_setting('app.hospital_id', true), '') = '' OR "hospitalId" = current_setting('app.hospital_id', true))
  WITH CHECK (COALESCE(current_setting('app.hospital_id', true), '') = '' OR "hospitalId" = current_setting('app.hospital_id', true));

ALTER TABLE "operation_theatres" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "operation_theatres" FORCE ROW LEVEL SECURITY;
CREATE POLICY "hospital_isolation" ON "operation_theatres"
  USING (COALESCE(current_setting('app.hospital_id', true), '') = '' OR "hospitalId" = current_setting('app.hospital_id', true))
  WITH CHECK (COALESCE(current_setting('app.hospital_id', true), '') = '' OR "hospitalId" = current_setting('app.hospital_id', true));

ALTER TABLE "patient_addresses" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "patient_addresses" FORCE ROW LEVEL SECURITY;
CREATE POLICY "hospital_isolation" ON "patient_addresses"
  USING (COALESCE(current_setting('app.hospital_id', true), '') = '' OR "hospitalId" = current_setting('app.hospital_id', true))
  WITH CHECK (COALESCE(current_setting('app.hospital_id', true), '') = '' OR "hospitalId" = current_setting('app.hospital_id', true));

ALTER TABLE "patient_allergies" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "patient_allergies" FORCE ROW LEVEL SECURITY;
CREATE POLICY "hospital_isolation" ON "patient_allergies"
  USING (COALESCE(current_setting('app.hospital_id', true), '') = '' OR "hospitalId" = current_setting('app.hospital_id', true))
  WITH CHECK (COALESCE(current_setting('app.hospital_id', true), '') = '' OR "hospitalId" = current_setting('app.hospital_id', true));

ALTER TABLE "patient_conditions" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "patient_conditions" FORCE ROW LEVEL SECURITY;
CREATE POLICY "hospital_isolation" ON "patient_conditions"
  USING (COALESCE(current_setting('app.hospital_id', true), '') = '' OR "hospitalId" = current_setting('app.hospital_id', true))
  WITH CHECK (COALESCE(current_setting('app.hospital_id', true), '') = '' OR "hospitalId" = current_setting('app.hospital_id', true));

ALTER TABLE "patient_consents" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "patient_consents" FORCE ROW LEVEL SECURITY;
CREATE POLICY "hospital_isolation" ON "patient_consents"
  USING (COALESCE(current_setting('app.hospital_id', true), '') = '' OR "hospitalId" = current_setting('app.hospital_id', true))
  WITH CHECK (COALESCE(current_setting('app.hospital_id', true), '') = '' OR "hospitalId" = current_setting('app.hospital_id', true));

ALTER TABLE "patient_contacts" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "patient_contacts" FORCE ROW LEVEL SECURITY;
CREATE POLICY "hospital_isolation" ON "patient_contacts"
  USING (COALESCE(current_setting('app.hospital_id', true), '') = '' OR "hospitalId" = current_setting('app.hospital_id', true))
  WITH CHECK (COALESCE(current_setting('app.hospital_id', true), '') = '' OR "hospitalId" = current_setting('app.hospital_id', true));

ALTER TABLE "patient_devices" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "patient_devices" FORCE ROW LEVEL SECURITY;
CREATE POLICY "hospital_isolation" ON "patient_devices"
  USING (COALESCE(current_setting('app.hospital_id', true), '') = '' OR "hospitalId" = current_setting('app.hospital_id', true))
  WITH CHECK (COALESCE(current_setting('app.hospital_id', true), '') = '' OR "hospitalId" = current_setting('app.hospital_id', true));

ALTER TABLE "patient_identifiers" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "patient_identifiers" FORCE ROW LEVEL SECURITY;
CREATE POLICY "hospital_isolation" ON "patient_identifiers"
  USING (COALESCE(current_setting('app.hospital_id', true), '') = '' OR "hospitalId" = current_setting('app.hospital_id', true))
  WITH CHECK (COALESCE(current_setting('app.hospital_id', true), '') = '' OR "hospitalId" = current_setting('app.hospital_id', true));

ALTER TABLE "patient_insurances" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "patient_insurances" FORCE ROW LEVEL SECURITY;
CREATE POLICY "hospital_isolation" ON "patient_insurances"
  USING (COALESCE(current_setting('app.hospital_id', true), '') = '' OR "hospitalId" = current_setting('app.hospital_id', true))
  WITH CHECK (COALESCE(current_setting('app.hospital_id', true), '') = '' OR "hospitalId" = current_setting('app.hospital_id', true));

ALTER TABLE "patient_medications" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "patient_medications" FORCE ROW LEVEL SECURITY;
CREATE POLICY "hospital_isolation" ON "patient_medications"
  USING (COALESCE(current_setting('app.hospital_id', true), '') = '' OR "hospitalId" = current_setting('app.hospital_id', true))
  WITH CHECK (COALESCE(current_setting('app.hospital_id', true), '') = '' OR "hospitalId" = current_setting('app.hospital_id', true));

ALTER TABLE "patients" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "patients" FORCE ROW LEVEL SECURITY;
CREATE POLICY "hospital_isolation" ON "patients"
  USING (COALESCE(current_setting('app.hospital_id', true), '') = '' OR "hospitalId" = current_setting('app.hospital_id', true))
  WITH CHECK (COALESCE(current_setting('app.hospital_id', true), '') = '' OR "hospitalId" = current_setting('app.hospital_id', true));

ALTER TABLE "payment_transactions" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "payment_transactions" FORCE ROW LEVEL SECURITY;
CREATE POLICY "hospital_isolation" ON "payment_transactions"
  USING (COALESCE(current_setting('app.hospital_id', true), '') = '' OR "hospitalId" = current_setting('app.hospital_id', true))
  WITH CHECK (COALESCE(current_setting('app.hospital_id', true), '') = '' OR "hospitalId" = current_setting('app.hospital_id', true));

ALTER TABLE "pharmacy_dispenses" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "pharmacy_dispenses" FORCE ROW LEVEL SECURITY;
CREATE POLICY "hospital_isolation" ON "pharmacy_dispenses"
  USING (COALESCE(current_setting('app.hospital_id', true), '') = '' OR "hospitalId" = current_setting('app.hospital_id', true))
  WITH CHECK (COALESCE(current_setting('app.hospital_id', true), '') = '' OR "hospitalId" = current_setting('app.hospital_id', true));

ALTER TABLE "phr_gateway_requests" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "phr_gateway_requests" FORCE ROW LEVEL SECURITY;
CREATE POLICY "hospital_isolation" ON "phr_gateway_requests"
  USING (COALESCE(current_setting('app.hospital_id', true), '') = '' OR "hospitalId" = current_setting('app.hospital_id', true))
  WITH CHECK (COALESCE(current_setting('app.hospital_id', true), '') = '' OR "hospitalId" = current_setting('app.hospital_id', true));

ALTER TABLE "prescription_items" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "prescription_items" FORCE ROW LEVEL SECURITY;
CREATE POLICY "hospital_isolation" ON "prescription_items"
  USING (COALESCE(current_setting('app.hospital_id', true), '') = '' OR "hospitalId" = current_setting('app.hospital_id', true))
  WITH CHECK (COALESCE(current_setting('app.hospital_id', true), '') = '' OR "hospitalId" = current_setting('app.hospital_id', true));

ALTER TABLE "radiology_orders" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "radiology_orders" FORCE ROW LEVEL SECURITY;
CREATE POLICY "hospital_isolation" ON "radiology_orders"
  USING (COALESCE(current_setting('app.hospital_id', true), '') = '' OR "hospitalId" = current_setting('app.hospital_id', true))
  WITH CHECK (COALESCE(current_setting('app.hospital_id', true), '') = '' OR "hospitalId" = current_setting('app.hospital_id', true));

ALTER TABLE "rooms" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "rooms" FORCE ROW LEVEL SECURITY;
CREATE POLICY "hospital_isolation" ON "rooms"
  USING (COALESCE(current_setting('app.hospital_id', true), '') = '' OR "hospitalId" = current_setting('app.hospital_id', true))
  WITH CHECK (COALESCE(current_setting('app.hospital_id', true), '') = '' OR "hospitalId" = current_setting('app.hospital_id', true));

ALTER TABLE "stock_batches" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "stock_batches" FORCE ROW LEVEL SECURITY;
CREATE POLICY "hospital_isolation" ON "stock_batches"
  USING (COALESCE(current_setting('app.hospital_id', true), '') = '' OR "hospitalId" = current_setting('app.hospital_id', true))
  WITH CHECK (COALESCE(current_setting('app.hospital_id', true), '') = '' OR "hospitalId" = current_setting('app.hospital_id', true));

ALTER TABLE "stock_movements" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "stock_movements" FORCE ROW LEVEL SECURITY;
CREATE POLICY "hospital_isolation" ON "stock_movements"
  USING (COALESCE(current_setting('app.hospital_id', true), '') = '' OR "hospitalId" = current_setting('app.hospital_id', true))
  WITH CHECK (COALESCE(current_setting('app.hospital_id', true), '') = '' OR "hospitalId" = current_setting('app.hospital_id', true));

ALTER TABLE "subdepartments" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "subdepartments" FORCE ROW LEVEL SECURITY;
CREATE POLICY "hospital_isolation" ON "subdepartments"
  USING (COALESCE(current_setting('app.hospital_id', true), '') = '' OR "hospitalId" = current_setting('app.hospital_id', true))
  WITH CHECK (COALESCE(current_setting('app.hospital_id', true), '') = '' OR "hospitalId" = current_setting('app.hospital_id', true));

ALTER TABLE "surgeries" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "surgeries" FORCE ROW LEVEL SECURITY;
CREATE POLICY "hospital_isolation" ON "surgeries"
  USING (COALESCE(current_setting('app.hospital_id', true), '') = '' OR "hospitalId" = current_setting('app.hospital_id', true))
  WITH CHECK (COALESCE(current_setting('app.hospital_id', true), '') = '' OR "hospitalId" = current_setting('app.hospital_id', true));

ALTER TABLE "surgery_events" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "surgery_events" FORCE ROW LEVEL SECURITY;
CREATE POLICY "hospital_isolation" ON "surgery_events"
  USING (COALESCE(current_setting('app.hospital_id', true), '') = '' OR "hospitalId" = current_setting('app.hospital_id', true))
  WITH CHECK (COALESCE(current_setting('app.hospital_id', true), '') = '' OR "hospitalId" = current_setting('app.hospital_id', true));

ALTER TABLE "wards" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "wards" FORCE ROW LEVEL SECURITY;
CREATE POLICY "hospital_isolation" ON "wards"
  USING (COALESCE(current_setting('app.hospital_id', true), '') = '' OR "hospitalId" = current_setting('app.hospital_id', true))
  WITH CHECK (COALESCE(current_setting('app.hospital_id', true), '') = '' OR "hospitalId" = current_setting('app.hospital_id', true));
