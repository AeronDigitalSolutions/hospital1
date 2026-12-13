# Implementation Status

What actually works end-to-end today (API + database + web), versus what is only designed.

| Area | Status |
| --- | --- |
| Authentication, sessions, RBAC, user/role administration | **Working** (database-backed, tested) |
| Audit trail | **Working** (`audit_events`, `/api/v1/admin/audit`) |
| Patient master: registration, search, duplicate check, update, 360 view, timeline | **Working** |
| Encounters: create, list, status lifecycle | **Working** (no clinical documentation yet) |
| Master data (departments, staff, doctors, wards, rooms, beds, services, investigations, medicines, diagnoses, procedures, tariffs, insurers, schemes) | **Working** (API); web console is read-only except bed status |
| Appointments: doctor timetables, leave, slot booking, tokens, check-in, no-show, live queue | **Working** (API + desk screen + patient app) |
| OPD consultation: vitals, notes, ICD-10 diagnoses, prescriptions with allergy check, completion | **Working** (API + doctor/nurse screens) |
| Patient app (Android/iOS): OTP sign-in, registration/linking, booking, token status, visits, prescriptions, account deletion | **Working**; store release pending (see APP_STORE_RELEASE.md) |
| IPD: live bed board, admission (gender/scheme/MLC checks, one bed per patient), bed transfer, cancellation, deposits, running bill, bed-day charges, final bill with deposits adjusted and refund due, credit approval, discharge (doctor initiates → billing → ward completes, bed to cleaning); patient app hospital stays with estimate and final discharge summary | **Working** (API + bed board + inpatient chart + billing Inpatients tab + patient app). Not built: doctor visit charges, packages, diet orders |
| Emergency: arrival registration (incl. unknown/unidentified patients), triage with vitals and danger signs (Red/Yellow/Green with suggested acuity; under-triage needs a reason), acuity-sorted board with waiting times and overdue flags, vital-sign alerts, ER trolleys, doctor assignment and "seen" time, resuscitation start/stop, medico-legal case number and police intimation, patient identification, disposition (admit to IPD incl. observation on the same trolley, discharge, refer, LAMA, absconded, death) with a timeline audit; ER medicines issued to the case and billed at the counter; ER evaluation fee at tariff | **Working** (API + ER board + case screen). Not built: doctor alerts on new Red cases, ambulance pre-alerts, MLC register printouts |
| Nursing: progress and nursing notes, inpatient vitals, medication administration record (scheduled doses from frequency, PRN doses, given/held/refused with reasons, doctor stop orders); pharmacy issues one day's supply to the ward, charged to the stay | **Working** |
| Pharmacy: batch/expiry stock, GRN receipts, write-offs, stock ledger, FEFO dispensing against prescriptions, returns | **Working** (no purchase orders / supplier ledger / indents yet) |
| Billing: unbilled charges (consultation, lab, imaging at tariff), invoices, cash/card/UPI collection, discounts with supervisor limit, refunds (supervisor), cashless scheme bills, cancellation, daily collection report; patient app bills with online payment | **Working**. Not built: IPD packages, PM-JAY/TPA claim submission, GST invoices |
| Operation theatres: theatre list by day with clash checks (theatre, surgeon, patient), booking from the inpatient chart, reschedule/cancel with reasons, pre-anaesthetic check (doctor; unfit blocks), pre-op checklist, WHO sign in / time out / sign out enforced in order (count discrepancy logged), theatre timings, intra-op anaesthesia chart, signed operative note (copied to the inpatient chart), recovery discharge with Aldrete score and transfer to ICU; surgery at procedure tariff and anaesthesia fee on the stay bill; discharge blocked while an operation is open | **Working** (API + theatre list + case screen). Not built: consumables/implant stock and billing, blood bank link, printouts |
| ICU: bed board sorted by risk, observations with NEWS2, MAP and GCS, ventilator settings (needs a tube), red alerts with doctor notification on escalation, overdue charting flag, intake/output with 24 h balance, lines/tubes/drains with device days, entries voided with a reason (never deleted); also usable as the obs & fluid chart on any ward | **Working** (API + ICU board + flowsheet). Not built: SOFA/APACHE scores, ventilator-day charges |
| Command centre: live KPIs for outpatients, inpatients and beds, emergency, lab and imaging turnaround, pharmacy stock, theatres and ICU, and finance; every KPI has a written definition (KPI dictionary at `/analytics/kpis`) and a target band; date presets and department filter; daily trends; ward occupancy; click-through to the patients or items behind a number. Finance needs billing access; lists that name patients need patient-record access and are audit-logged | **Working** (API + command centre screen). Numbers are computed live from the operational database (no separate warehouse yet) |
| Reports & registers: new registrations, OPD register, admission & discharge register (incl. deaths and current inpatients), emergency register, medico-legal case register, lab and imaging turnaround (incl. over-target and critical results), pharmacy reorder/expiry, OT register, collections, outstanding bills, bed status; on-screen preview and CSV download (Excel-safe); every view and download audit-logged | **Working** (API + reports screen). Not built: PDF/print layouts, scheduled e-mailing of reports |
| Integrations (ABDM / FHIR / PACS) | Not built |
| Laboratory: ordering, sample barcodes, results with reference/critical flags, two-person verification, critical alerts | **Working** (API + lab screen + doctor view + patient app) |
| Radiology: ordering, scheduling, accession number, reporting | **Working** (no PACS/DICOM viewer yet) |
| Notifications: in-app list + Expo push (appointments, reports, visit summary, critical results to doctors) | **Working** |
| Online payment of consultation fee (Razorpay payment links + signed webhook) | **Working**; refunds are handled manually at the billing counter |

The web screens for the modules marked "Not built" exist as a **design preview** only. They are
switched off unless `NEXT_PUBLIC_ENABLE_MODULE_PREVIEWS=true`, keep sample data in the browser,
and show a "nothing is saved" banner. Do not enable them on a deployment used by real staff.

See the gap audit for the delivery plan (P1 core OPD flow, P2 diagnostics/inpatient/pharmacy/billing, ...).
