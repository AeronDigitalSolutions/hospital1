-- Tenant rows default to the hospital of the current DB session (app.hospital_id, set per request by the
-- tenant extension). The extension also stamps hospitalId explicitly; this keeps raw inserts honest too.
-- AlterTable
ALTER TABLE "abdm_care_contexts" ALTER COLUMN "hospitalId" SET DEFAULT NULLIF(current_setting('app.hospital_id', true), '');

-- AlterTable
ALTER TABLE "abdm_consent_requests" ALTER COLUMN "hospitalId" SET DEFAULT NULLIF(current_setting('app.hospital_id', true), '');

-- AlterTable
ALTER TABLE "abdm_consents" ALTER COLUMN "hospitalId" SET DEFAULT NULLIF(current_setting('app.hospital_id', true), '');

-- AlterTable
ALTER TABLE "abdm_health_records" ALTER COLUMN "hospitalId" SET DEFAULT NULLIF(current_setting('app.hospital_id', true), '');

-- AlterTable
ALTER TABLE "abdm_link_requests" ALTER COLUMN "hospitalId" SET DEFAULT NULLIF(current_setting('app.hospital_id', true), '');

-- AlterTable
ALTER TABLE "abdm_link_tokens" ALTER COLUMN "hospitalId" SET DEFAULT NULLIF(current_setting('app.hospital_id', true), '');

-- AlterTable
ALTER TABLE "abdm_share_requests" ALTER COLUMN "hospitalId" SET DEFAULT NULLIF(current_setting('app.hospital_id', true), '');

-- AlterTable
ALTER TABLE "abdm_subscriptions" ALTER COLUMN "hospitalId" SET DEFAULT NULLIF(current_setting('app.hospital_id', true), '');

-- AlterTable
ALTER TABLE "abha_sessions" ALTER COLUMN "hospitalId" SET DEFAULT NULLIF(current_setting('app.hospital_id', true), '');

-- AlterTable
ALTER TABLE "abha_verifications" ALTER COLUMN "hospitalId" SET DEFAULT NULLIF(current_setting('app.hospital_id', true), '');

-- AlterTable
ALTER TABLE "admission_deposits" ALTER COLUMN "hospitalId" SET DEFAULT NULLIF(current_setting('app.hospital_id', true), '');

-- AlterTable
ALTER TABLE "appointments" ALTER COLUMN "hospitalId" SET DEFAULT NULLIF(current_setting('app.hospital_id', true), '');

-- AlterTable
ALTER TABLE "bed_stays" ALTER COLUMN "hospitalId" SET DEFAULT NULLIF(current_setting('app.hospital_id', true), '');

-- AlterTable
ALTER TABLE "beds" ALTER COLUMN "hospitalId" SET DEFAULT NULLIF(current_setting('app.hospital_id', true), '');

-- AlterTable
ALTER TABLE "clinical_diagnoses" ALTER COLUMN "hospitalId" SET DEFAULT NULLIF(current_setting('app.hospital_id', true), '');

-- AlterTable
ALTER TABLE "clinical_notes" ALTER COLUMN "hospitalId" SET DEFAULT NULLIF(current_setting('app.hospital_id', true), '');

-- AlterTable
ALTER TABLE "clinical_prescriptions" ALTER COLUMN "hospitalId" SET DEFAULT NULLIF(current_setting('app.hospital_id', true), '');

-- AlterTable
ALTER TABLE "clinical_vitals" ALTER COLUMN "hospitalId" SET DEFAULT NULLIF(current_setting('app.hospital_id', true), '');

-- AlterTable
ALTER TABLE "departments" ALTER COLUMN "hospitalId" SET DEFAULT NULLIF(current_setting('app.hospital_id', true), '');

-- AlterTable
ALTER TABLE "discharge_summaries" ALTER COLUMN "hospitalId" SET DEFAULT NULLIF(current_setting('app.hospital_id', true), '');

-- AlterTable
ALTER TABLE "dispense_items" ALTER COLUMN "hospitalId" SET DEFAULT NULLIF(current_setting('app.hospital_id', true), '');

-- AlterTable
ALTER TABLE "doctor_leaves" ALTER COLUMN "hospitalId" SET DEFAULT NULLIF(current_setting('app.hospital_id', true), '');

-- AlterTable
ALTER TABLE "doctor_schedules" ALTER COLUMN "hospitalId" SET DEFAULT NULLIF(current_setting('app.hospital_id', true), '');

-- AlterTable
ALTER TABLE "emergency_case_events" ALTER COLUMN "hospitalId" SET DEFAULT NULLIF(current_setting('app.hospital_id', true), '');

-- AlterTable
ALTER TABLE "emergency_cases" ALTER COLUMN "hospitalId" SET DEFAULT NULLIF(current_setting('app.hospital_id', true), '');

-- AlterTable
ALTER TABLE "emergency_contacts" ALTER COLUMN "hospitalId" SET DEFAULT NULLIF(current_setting('app.hospital_id', true), '');

-- AlterTable
ALTER TABLE "encounters" ALTER COLUMN "hospitalId" SET DEFAULT NULLIF(current_setting('app.hospital_id', true), '');

-- AlterTable
ALTER TABLE "fluid_balance_entries" ALTER COLUMN "hospitalId" SET DEFAULT NULLIF(current_setting('app.hospital_id', true), '');

-- AlterTable
ALTER TABLE "icu_observations" ALTER COLUMN "hospitalId" SET DEFAULT NULLIF(current_setting('app.hospital_id', true), '');

-- AlterTable
ALTER TABLE "inpatient_admissions" ALTER COLUMN "hospitalId" SET DEFAULT NULLIF(current_setting('app.hospital_id', true), '');

-- AlterTable
ALTER TABLE "integration_messages" ALTER COLUMN "hospitalId" SET DEFAULT NULLIF(current_setting('app.hospital_id', true), '');

-- AlterTable
ALTER TABLE "invoice_items" ALTER COLUMN "hospitalId" SET DEFAULT NULLIF(current_setting('app.hospital_id', true), '');

-- AlterTable
ALTER TABLE "invoices" ALTER COLUMN "hospitalId" SET DEFAULT NULLIF(current_setting('app.hospital_id', true), '');

-- AlterTable
ALTER TABLE "lab_order_items" ALTER COLUMN "hospitalId" SET DEFAULT NULLIF(current_setting('app.hospital_id', true), '');

-- AlterTable
ALTER TABLE "lab_orders" ALTER COLUMN "hospitalId" SET DEFAULT NULLIF(current_setting('app.hospital_id', true), '');

-- AlterTable
ALTER TABLE "lab_results" ALTER COLUMN "hospitalId" SET DEFAULT NULLIF(current_setting('app.hospital_id', true), '');

-- AlterTable
ALTER TABLE "medication_administrations" ALTER COLUMN "hospitalId" SET DEFAULT NULLIF(current_setting('app.hospital_id', true), '');

-- AlterTable
ALTER TABLE "notifications" ALTER COLUMN "hospitalId" SET DEFAULT NULLIF(current_setting('app.hospital_id', true), '');

-- AlterTable
ALTER TABLE "online_payment_attempts" ALTER COLUMN "hospitalId" SET DEFAULT NULLIF(current_setting('app.hospital_id', true), '');

-- AlterTable
ALTER TABLE "operation_theatres" ALTER COLUMN "hospitalId" SET DEFAULT NULLIF(current_setting('app.hospital_id', true), '');

-- AlterTable
ALTER TABLE "patient_addresses" ALTER COLUMN "hospitalId" SET DEFAULT NULLIF(current_setting('app.hospital_id', true), '');

-- AlterTable
ALTER TABLE "patient_allergies" ALTER COLUMN "hospitalId" SET DEFAULT NULLIF(current_setting('app.hospital_id', true), '');

-- AlterTable
ALTER TABLE "patient_conditions" ALTER COLUMN "hospitalId" SET DEFAULT NULLIF(current_setting('app.hospital_id', true), '');

-- AlterTable
ALTER TABLE "patient_consents" ALTER COLUMN "hospitalId" SET DEFAULT NULLIF(current_setting('app.hospital_id', true), '');

-- AlterTable
ALTER TABLE "patient_contacts" ALTER COLUMN "hospitalId" SET DEFAULT NULLIF(current_setting('app.hospital_id', true), '');

-- AlterTable
ALTER TABLE "patient_devices" ALTER COLUMN "hospitalId" SET DEFAULT NULLIF(current_setting('app.hospital_id', true), '');

-- AlterTable
ALTER TABLE "patient_identifiers" ALTER COLUMN "hospitalId" SET DEFAULT NULLIF(current_setting('app.hospital_id', true), '');

-- AlterTable
ALTER TABLE "patient_insurances" ALTER COLUMN "hospitalId" SET DEFAULT NULLIF(current_setting('app.hospital_id', true), '');

-- AlterTable
ALTER TABLE "patient_medications" ALTER COLUMN "hospitalId" SET DEFAULT NULLIF(current_setting('app.hospital_id', true), '');

-- AlterTable
ALTER TABLE "patients" ALTER COLUMN "hospitalId" SET DEFAULT NULLIF(current_setting('app.hospital_id', true), '');

-- AlterTable
ALTER TABLE "payment_transactions" ALTER COLUMN "hospitalId" SET DEFAULT NULLIF(current_setting('app.hospital_id', true), '');

-- AlterTable
ALTER TABLE "pharmacy_dispenses" ALTER COLUMN "hospitalId" SET DEFAULT NULLIF(current_setting('app.hospital_id', true), '');

-- AlterTable
ALTER TABLE "phr_gateway_requests" ALTER COLUMN "hospitalId" SET DEFAULT NULLIF(current_setting('app.hospital_id', true), '');

-- AlterTable
ALTER TABLE "prescription_items" ALTER COLUMN "hospitalId" SET DEFAULT NULLIF(current_setting('app.hospital_id', true), '');

-- AlterTable
ALTER TABLE "radiology_orders" ALTER COLUMN "hospitalId" SET DEFAULT NULLIF(current_setting('app.hospital_id', true), '');

-- AlterTable
ALTER TABLE "rooms" ALTER COLUMN "hospitalId" SET DEFAULT NULLIF(current_setting('app.hospital_id', true), '');

-- AlterTable
ALTER TABLE "stock_batches" ALTER COLUMN "hospitalId" SET DEFAULT NULLIF(current_setting('app.hospital_id', true), '');

-- AlterTable
ALTER TABLE "stock_movements" ALTER COLUMN "hospitalId" SET DEFAULT NULLIF(current_setting('app.hospital_id', true), '');

-- AlterTable
ALTER TABLE "subdepartments" ALTER COLUMN "hospitalId" SET DEFAULT NULLIF(current_setting('app.hospital_id', true), '');

-- AlterTable
ALTER TABLE "surgeries" ALTER COLUMN "hospitalId" SET DEFAULT NULLIF(current_setting('app.hospital_id', true), '');

-- AlterTable
ALTER TABLE "surgery_events" ALTER COLUMN "hospitalId" SET DEFAULT NULLIF(current_setting('app.hospital_id', true), '');

-- AlterTable
ALTER TABLE "wards" ALTER COLUMN "hospitalId" SET DEFAULT NULLIF(current_setting('app.hospital_id', true), '');

