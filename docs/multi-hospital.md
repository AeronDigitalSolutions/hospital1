# Multi-hospital

One Chikitsaalye server and one database serve any number of hospitals. Adding a hospital is a
row in **Admin › Hospitals**, not a new server. A patient is one person with a registration (UHID)
at each hospital they use, and sees all of them in the app under **My hospitals**.

## 1. Every clinical and billing row belongs to a hospital

Every clinical and billing table has a `hospitalId` column: patients and their sub-records,
encounters, appointments, OPD, lab, radiology, pharmacy stock and dispensing, IPD, emergency, OT,
ICU, invoices and payments, notifications, the integration outbox, every ABDM/ABHA table and
the audit log. The `multi_hospital` migration set existing rows to the first hospital (UPUMS).

Some data is **shared** by all hospitals: the master catalogues (medicines, investigations,
diagnoses, procedures, tariffs, insurers, government schemes), roles and permissions, staff
accounts and doctor profiles, sessions, and the global document-number sequences. Document numbers
never collide across hospitals.

Some codes are **unique per hospital**: department, ward, room, bed and OT codes; patient
identifiers (two hospitals may both hold the same ABHA number for the same person); and the
Scan & Share token numbers.

### Enforced in one place

`packages/database/src/tenant.ts` wraps the one Prisma client every module uses.

- **Request context.** The auth middleware works out the request's hospital (below) and runs the
  rest of the request inside it (`runWithHospital`, AsyncLocalStorage).
- **Reads, updates and deletes.** `hospitalId = <current>` is added to every one, `findUnique`
  included. Another hospital's row is simply "not found". No service adds this filter by hand, so
  a forgotten filter cannot leak.
- **Creates.** `hospitalId` is stamped on every create, nested creates included. A write that
  names another hospital throws `CrossHospitalWriteError`.
- **Row-level security underneath.** Each query, and each raw SQL statement, runs with the
  Postgres setting `app.hospital_id`. Policies on every tenant table (`FORCE ROW LEVEL SECURITY`)
  hide and refuse other hospitals' rows. This covers raw SQL, joins and anything that gets past
  the extension. The database user is neither a superuser nor `BYPASSRLS`, and a test checks this.
- **System context.** No hospital means start-up, seeding, cross-hospital lookups by a global key,
  or the outbox worker before it picks a message. In system context nothing is filtered, and
  creates default to the home hospital (`HOSPITAL_CODE`). Code enters it explicitly with
  `runAsSystem(...)`. It is used only where crossing hospitals is the point, for example
  "My hospitals" or a payment webhook finding its bill.

Work that has no staff login also runs inside the right hospital:

| Entry point | Hospital comes from |
|---|---|
| ABDM gateway callbacks | `X-HIP-ID` / `X-HIU-ID` → the hospital with that HIP/HIU id. An unknown facility is refused with 404. |
| HIU data push | The consent the transaction belongs to |
| Razorpay webhook and return | The payment-link attempt, checked against that hospital's secret |
| Integration outbox worker | The message (`integration_messages.hospitalId`) |

The tests in `apps/api/test/phase11-multi-hospital.test.ts` try to cross hospitals and must fail:
through the API, through Prisma with no filter, and through raw SQL under row-level security.

## 2. Staff work in a hospital

- `user_hospitals` lists the hospitals each staff account works in; one membership is marked usual.
- **Sign-in.** `POST /auth/login` takes an optional `hospitalId` and returns `hospital` and
  `hospitals`. When there is more than one, the web asks *"Which one are you working at now?"*.
- **Switching.** The hospital code in the top bar becomes a switcher. It calls
  `POST /auth/switch-hospital`, which moves the session; the tokens stay the same.
  `GET /auth/hospitals` lists the hospitals.
- **Access is checked on every request.** A session's hospital is checked against the memberships.
  Removing a membership ends access to that hospital at once.
- **Super admins** may work in any active hospital.
- **New staff accounts** belong to the hospital they were created in. Add more hospitals in
  Admin › Hospitals › Staff.

## 3. One person, many hospitals

- A **Person** (`persons`) is one record per human, shared by all hospitals. It holds name, date
  of birth, gender, mobile and ABHA number.
- A **Registration** is the existing `patients` row: that person's UHID and records at one hospital.
  It carries `personId`.
- **Matching** a new registration to a Person (`apps/api/src/modules/persons/persons.service.ts`)
  is deliberately strict:
  1. Same ABHA number → same person.
  2. Same mobile **and** date of birth **and** first name → same person. A family sharing one phone
     stays separate.
  3. Otherwise → a new Person.

  When a hospital verifies an ABHA number, it is recorded on the Person. If another Person already
  has that number, the registration moves to that Person. Any other merge is an admin action.
- **The patient app account belongs to the Person** (`users.personId`). Every request carries
  `X-Hospital-Id`, and the server answers with the person's registration at that hospital. Asking
  for a hospital where they are not registered returns 403.
  - `GET /me/hospitals` lists every hospital, marked with the person's UHID where they have one.
  - `POST /me/hospitals/:id/register` creates a registration there from the Person's details, when
    `PATIENT_SELF_REGISTRATION` is on.
- **In the app**, Profile › My hospitals switches hospital or registers at another one. Saved
  offline copies are kept apart per hospital. Queued offline actions are sent to the hospital they
  were made in.

## 4. Hospital settings live in the database

Admin › Hospitals (`/administration/hospitals`; API `/api/v1/admin/hospitals`) holds each hospital's:

- name, short name, address, contact, logo;
- **UHID prefix** (unique), e.g. `UPUMS-2026-000123` / `KGMU-2026-000001`;
- **ABDM**: HIP id, HIP name, HIU id, HFR id, health-locker id. Each hospital is its own HIP;
  one bridge URL serves them all, and the gateway names the facility in each call;
- **payments**: provider, Razorpay key id, key secret, webhook secret;
- **SMS**: provider, sender id, MSG91 auth key.

Secrets are **write-only**. They are stored AES-256-GCM encrypted with `SETTINGS_ENCRYPTION_KEY`
(`openssl rand -hex 32`; required in production). The API only says whether each one is set.
Settings are cached for 30 seconds; ABDM ids are refreshed every minute and after each edit.

**Who can manage hospitals.** Super admins add hospitals and edit any of them. A hospital admin
edits the hospital they are working in.

**The home hospital** (`HOSPITAL_CODE`) keeps its `.env` values as a fallback. On the first start
after the upgrade, those values are copied into its empty fields: UHID prefix, ABDM ids, Razorpay
and MSG91 keys. Other hospitals never inherit the home hospital's ABDM ids or keys.

## Adding a hospital

1. **Admin › Hospitals › Add hospital.** Enter the code (permanent), the name and the UHID prefix.
2. Fill in the address, logo, ABDM ids (after registering the facility in HFR), and payment and SMS keys.
3. Switch to the new hospital from the top bar. Set up its departments, wards, beds, OTs, doctors'
   schedules and stock in Master data.
4. In the new hospital's Staff section, add the staff who work there. A doctor at two hospitals is
   added to both.
5. In the Razorpay dashboard, point the hospital's webhook at the same
   `/api/v1/payments/razorpay/webhook`.

## Not done yet

- **Per-hospital catalogue prices.** Tariffs and medicines are shared.
- **Per-hospital roles.** A member has the same roles in every hospital they work in.
- **A screen to merge two Persons.**
