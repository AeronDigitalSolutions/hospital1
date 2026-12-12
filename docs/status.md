# Implementation Status

What actually works end-to-end today (API + database + web), versus what is only designed.

| Area | Status |
| --- | --- |
| Authentication, sessions, RBAC, user/role administration | **Working** (database-backed, tested) |
| Audit trail | **Working** (`audit_events`, `/api/v1/admin/audit`) |
| Patient master: registration, search, duplicate check, update, 360 view, timeline | **Working** |
| Encounters: create, list, status lifecycle | **Working** (no clinical documentation yet) |
| Master data (departments, staff, doctors, wards, rooms, beds, services, investigations, medicines, diagnoses, procedures, tariffs, insurers, schemes) | **Working** (API); web console is read-only except bed status |
| Appointments / OPD queue | Not built (API answers 501) |
| IPD admission, transfer, discharge | Not built |
| Emergency triage | Not built |
| Nursing, medication administration | Not built |
| Laboratory, radiology | Not built |
| Pharmacy, inventory | Not built |
| Billing, payments, claims | Not built |
| OT, ICU | Not built |
| Notifications, integrations (ABDM / FHIR / PACS), analytics | Not built |
| Patient portal app (`apps/patient`) | Not built (patients can view their own record in the web app) |

The web screens for the modules marked "Not built" exist as a **design preview** only. They are
switched off unless `NEXT_PUBLIC_ENABLE_MODULE_PREVIEWS=true`, keep sample data in the browser,
and show a "nothing is saved" banner. Do not enable them on a deployment used by real staff.

See the gap audit for the delivery plan (P1 core OPD flow, P2 diagnostics/inpatient/pharmacy/billing, ...).
