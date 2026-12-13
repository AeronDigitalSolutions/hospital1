# ABDM sandbox: setup and milestone checklist

This guide covers getting Chikitsaalye through the ABDM sandbox milestones as a hospital system
(HIP and HIU). All the work here runs against the ABDM **sandbox** only. Never use real patient
data on the sandbox test server.

## 1. One-time setup

1. **Sandbox credentials.** Apply on the ABDM sandbox portal (sandbox.abdm.gov.in) for a client
   id and secret. The client id is also your **bridge id**.
2. **HFR facility id.** Register the hospital in the Health Facility Registry (HFR) sandbox and
   note the facility id (`IN` + 10 characters). Use it as `ABDM_HIP_ID` (and `ABDM_HIU_ID`,
   unless ABDM gave you a separate HIU id).
3. **A separate, internet-facing test server** with HTTPS (ABDM must be able to reach it). On it, set:

   ```
   NODE_ENV=production
   ABDM_SANDBOX_TEST_SERVER=true      # allows sandbox mode on a production build; test server only
   ABDM_MODE=sandbox
   ABDM_CLIENT_ID=<sandbox client id>
   ABDM_CLIENT_SECRET=<sandbox secret>
   ABDM_HIP_ID=<HFR facility id>
   ABDM_HIP_NAME=UPUMS Saifai
   ABDM_CM_ID=sbx
   PUBLIC_BASE_URL=https://<test server domain>
   ```

   The gateway, ABHA and HFR URLs default to the sandbox.
4. Log in as an administrator. Go to **ABDM & integrations → ABDM registries** and:
   - **Set bridge URL.** The callback URL is `https://<domain>/api/v1/abdm`.
   - **Link this facility's services in HFR.** Enter the facility id and name, tick HIP and HIU,
     and save. Use the facility search on the same page to find the exact name.
   - Check that "Services ABDM knows" lists your HIP and HIU.
5. Use **Integration console → Test connection** to confirm the gateway session works.

## 2. Where each milestone lives

| Milestone | NHA test cases | Where in Chikitsaalye |
|---|---|---|
| **M1 ABHA** | CRT_ABHA_101–114: create with Aadhaar OTP. Consent shown verbatim, "I agree" recorded with who and when, 12-digit Aadhaar check, resend after 60 s (at most twice), communication-mobile OTP when it differs from Aadhaar's, ABHA address suggestions or a custom one, profile, ABHA card view/download | Registration → **Use ABHA → Create new ABHA**; or the patient page → ABHA → "Create ABHA…" |
| | VRFY_ABHA_101/201: verify by ABHA number (mobile/Aadhaar OTP) | Patient page → ABHA → "Verify and link ABHA number" |
| | VRFY_ABHA_102/202: verify by ABHA address | **Use ABHA → Verify ABHA by ABHA address** |
| | VRFY_ABHA_301–308: find by mobile, list profiles, choose, OTP, profile, fill registration, detect already linked | **Use ABHA → Find ABHA** |
| | VRFY_ABHA_401–405: by Aadhaar number | **Use ABHA → Verify ABHA by Aadhaar number** |
| | TAGGING; SHARE_PATIENT_PROFILE_701/702 (Scan & Share) | One ABHA per patient is enforced. Scan & Share queue on the integrations page |
| **M2 HIP** | Discovery (mobile + name + gender + age within ±5 years), user-initiated linking with OTP, HIP-initiated linking, deep-link SMS (sent automatically for new records of patients without ABHA, and by hand), consent notify, encrypted data transfer (Fidelius) of only the consented types and dates, transfer notify | Automatic: gateway callbacks under `/api/v1/abdm/api/v3/...`. Desk: patient page → ABHA |
| **M3 HIU** | Consent request (all 8 HI types, purpose, date range, expiry from 2 minutes to 90 days); list with ABHA address, status and expiry; fetch on grant; decrypt and show FHIR (structured summary, full JSON, attachments); no access when denied, revoked or expired; data erased at expiry | Patient page → **History → Records from other facilities** (doctors) |
| **M4 Registries** | HFR-118–123 bridge linkage; HFR-001–009 facility search | **ABDM & integrations → ABDM registries** |
| **P1 PHR registration and login** | Create an ABHA address with mobile OTP (existing addresses shown first, details, state/district, User Information Agreement, address suggestions and availability, password rules, Personal Data Processing Consent); sign in by mobile, ABHA address (password, mobile OTP or Aadhaar OTP), ABHA number, Aadhaar or email; choose among several addresses; refresh and sign out; several profiles on one phone | Patient app → **ABHA** tab → "Sign in with ABHA" / "Create a new ABHA address" |
| **P2 PHR profile, linking, consents, Scan & Share** | Profile with KYC / self-declared status, ABHA card and QR, edit (address only when KYC-verified), change mobile/email with OTP, email verification link, link ABHA number, reset password; search hospitals or health programmes, discover with patient ID, link chosen records with the hospital's OTP, "Couldn't Connect" / "No health records found" / "No new health record to link"; linked facilities; consent requests and approved consents with narrowing (types, dates, expiry, records), deny, revoke; Scan & Share by camera, link or typed code, token with expiry, history | ABHA tab → Profile, Link my health records, Linked facilities, Consents, Scan & Share. Deep link `chikitsaalye://share?hip-id=…&counter-id=…` |
| **P3 subscriptions and fetching** | Subscription requests: approve for all or chosen hospitals, record types, LINK/DATA, period, with optional auto-approval; deny; edit; pause/resume; auto-approval on/off. "Pull records" from a linked hospital (the hospital acts as HIU for the patient, purpose PATRQT); records shown once the consent is granted | ABHA tab → Subscriptions, Linked facilities → Pull records, My health records |
| **P4 health locker** | Set up the hospital as the patient's locker (setup-locker, then a locker subscription to the ABHA address with auto-approval); LINK events raise a consent request, DATA events fetch with the standing consent; locker settings with auto-approval switches | ABHA tab → Health locker |

Test identities: use the sandbox test Aadhaar numbers and ABHA accounts that ABDM gives you.
In the sandbox the OTP arrives on the test mobile linked to them.

## 3. Not built (say so in the submission, or use the ABDM portals)

- **CRT_ABHA_301–308 (ABHA by demographic authentication).** This is for government programme
  apps doing assisted enrolment without OTP. The hospital creates ABHA with Aadhaar OTP instead.
- **HFR-010–117 (facility registration and update through the API).** These are for facility
  registry apps. Register and update UPUMS on the HFR portal.
- **HPR test cases (creating Healthcare Professional IDs).** Doctors create their HPR ID on the
  HPR portal (hpr.abdm.gov.in).
- **P1–P4 extras not in the app:** ABHA address deactivation/deletion and the profile photo
  upload (both can be done in the ABHA app); state/district filters on hospital search.
- P1–P4 are a separate PHR-app certification from M1–M4. The PHR APIs go through the API server
  (`/api/v1/me/abha/...`), which holds the gateway session and encrypts identifiers, OTPs and
  passwords; the app keeps the patient's ABHA tokens in secure storage and sends the access
  token in `X-ABHA-Token`. Set `ABDM_LOCKER_ID` if the locker has its own id (defaults to the HIU id).

## 4. Trying it locally without ABDM

```
cd apps/api && npx tsx test/mocks/run.ts           # mock gateway, ABHA, HFR on :4610
ABDM_MODE=sandbox ABDM_GATEWAY_URL=http://127.0.0.1:4610/gateway \
ABDM_ABHA_URL=http://127.0.0.1:4610/abha ABDM_FACILITY_URL=http://127.0.0.1:4610/hfr \
ABDM_CLIENT_ID=test-client ABDM_CLIENT_SECRET=test-secret-do-not-use \
ABDM_HIP_ID=UPUMS-TEST-HIP PUBLIC_BASE_URL=http://localhost:4000 node dist/index.js
```

- Mock OTP: `123456`.
- Mock Aadhaar with no ABHA yet: `234123412346`.
- Mock mobile with an ABHA: `9000000001`.
- `POST http://127.0.0.1:4612/grant {"consentRequestId": "..."}` grants an HIU consent request.
- PHR app (P1–P4): mock accounts sign in with OTP `123456`, and the KYC ones also with the password
  `Saifai@Care9`; mobile `9000000001` also has a self-declared address `ramesh.v80@sbx` (OTP only).
  Hospital `OTHER-HIP-1` has records to discover and link (OTP `123456`); `OFFLINE-HIP` never
  answers (shows "Couldn't Connect" after a minute); `test.ramesh@sbx` has a waiting
  subscription request from `OTHER-HIU-1`. Point the app at the API with `EXPO_PUBLIC_API_URL`.
