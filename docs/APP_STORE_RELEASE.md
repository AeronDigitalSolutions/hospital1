# Publishing the Chikitsaalye patient app (Google Play & App Store)

The app is in `mobile/patient-app` (Expo SDK 57, React Native). Builds are made in Expo's cloud
(EAS), so **no Mac or Android Studio is needed**. Expect 2–4 weeks for the first release,
most of it waiting for account verification and store review.

---

## 0. Before anything else

| Item | Why | Who |
|---|---|---|
| Written approval from the hospital to publish under its name | Stores reject medical apps that use an institution's name without authority | Hospital administration |
| Server live on **HTTPS** with a domain (see `HOSTINGER_DEPLOYMENT_GUIDE.md`) | The app refuses non-HTTPS production builds | IT |
| SMS sign-in working: MSG91 account + DLT-approved OTP template; `SMS_PROVIDER=msg91` in `.env` | Patients sign in with SMS codes | IT |
| Privacy policy reviewed: fill the `[bracketed]` items in `apps/web/src/app/privacy/page.tsx` and `account-deletion/page.tsx` | Both stores require a public privacy policy and deletion page | Legal / compliance |
| A hospital-owned phone number for store reviewers: set `APP_REVIEW_PHONE` and `APP_REVIEW_OTP` in `.env` | Reviewers cannot receive your SMS codes | IT |
| Official logo (1024×1024 PNG, no transparency) to replace `mobile/patient-app/assets/icon.png` | Current icon is a placeholder | Hospital |

## 1. Accounts (one time)

1. **Expo**: create a free organisation account at expo.dev (e.g. `chikitsaalye`).
2. **Google Play Console**: play.google.com/console, register as an **Organization** ($25 one-time).
   Needs a D-U-N-S number and organisation verification (several days).
3. **Apple Developer Program**: developer.apple.com/programs, enrol as an **Organization** ($99/year).
   Needs a D-U-N-S number; Apple calls to verify (1–2 weeks).

Keep the store logins and signing keys with the hospital, not with an individual developer.

## 2. Configure the app

Edit `mobile/patient-app/eas.json`, production profile:

```json
"EXPO_PUBLIC_API_URL": "https://hms.your-hospital.org",
"PRIVACY_POLICY_URL": "https://hms.your-hospital.org/privacy",
"SUPPORT_PHONE": "+91XXXXXXXXXX"
```

The app identifier defaults to `in.chikitsaalye.patient`. To use the hospital's own domain, set
`APP_ID` (e.g. `in.ac.upums.patient`) **before the first upload**; it can never change afterwards.

## 3. Build

```bash
cd mobile/patient-app
npm ci
npx eas-cli@latest login
npx eas-cli@latest init                 # links the project; copy the project ID it prints
#   then set EAS_PROJECT_ID (and EXPO_OWNER) as EAS environment variables or in eas.json "env"
npx eas-cli@latest build --platform android --profile production
npx eas-cli@latest build --platform ios --profile production
```

- Android: EAS creates and stores the upload keystore. **Download a backup** (`eas credentials`).
- iOS: EAS signs in to your Apple account and creates certificates and provisioning profiles.
- Test first with `--profile preview` (an installable APK, and iOS TestFlight builds).

## 4. Google Play

1. Create the app in Play Console (name, default language, App, Free).
2. **App content** section:
   - Privacy policy URL: `https://<domain>/privacy`
   - App access: "All or some functionality is restricted" → give the reviewer phone number and code.
   - Ads: No.
   - Content rating questionnaire: medical reference / no user-generated content → typically "Everyone".
   - Target audience: 18+ (patients under 18 are managed by guardians).
   - **Health apps declaration**: select *Medical → Patient health records / appointment booking*.
   - **Data safety** (answers matching this app):

     | Data type | Collected | Shared | Purpose | Optional |
     |---|---|---|---|---|
     | Name, phone number, email | Yes | No | App functionality, account management | Email optional |
     | Health info (medical records, prescriptions) | Yes | No | App functionality | No |
     | Date of birth, gender (other personal info) | Yes | No | App functionality | No |
     | App activity / device IDs, location, contacts, photos | **No** | | | |

     Data is encrypted in transit: Yes. Users can request deletion: Yes (in app + `/account-deletion`).
   - **Account deletion URL**: `https://<domain>/account-deletion`.
   - Government apps: only if the hospital is a government body, provide the authorisation letter.
3. Upload the `.aab` (or `npx eas-cli submit --platform android`, after creating a Google service
   account key saved as `google-play-service-account.json`, which is git-ignored).
4. Start with **Internal testing**, then Closed testing. New personal developer accounts must run a
   closed test with 12+ testers for 14 days; organisation accounts are exempt.
5. Promote to Production.

## 5. Apple App Store

1. App Store Connect → Apps → **+** → bundle ID `in.chikitsaalye.patient` (or your `APP_ID`).
2. **App Privacy** ("nutrition label"):
   - Contact info (name, phone, email), Health & fitness (health records), Identifiers (user ID):
     *Linked to the user*, used for *App functionality*, **not** used for tracking.
   - No tracking; no data used for advertising.
3. Category: Medical. Age rating: answer "Medical/Treatment information: Infrequent/Mild" → 12+ or 17+.
4. **Review notes** (important for medical apps):
   > This app is the official patient app of <Hospital>. Patients book OPD appointments, see their
   > token number, and view their visit summaries and prescriptions. It does not diagnose or give
   > medical advice. Sign in with phone <APP_REVIEW_PHONE> and code <APP_REVIEW_OTP>.
   > Account deletion: Profile → Delete my account. Authorisation letter from the hospital attached.
5. Attach the hospital's authorisation letter (Guideline 5.1.1 / 1.4.1 for medical apps).
6. Upload with `npx eas-cli submit --platform ios`, wait for processing, add to the version, submit.

## 5a. Payments, push and reports: store notes

- **Payments**: consultation fees are for a real-world service, so both stores allow an external
  payment gateway (Razorpay) instead of in-app purchase (Apple guideline 3.1.3(e)/(f), Google
  Payments policy for physical goods and services). Card/UPI details are entered on Razorpay's
  page; the app never sees them. In the Data safety form, "Financial info" is **not** collected by
  the app; mention Razorpay as a payment processor in the privacy policy.
- **Push notifications**: Android 13+ and iOS ask the patient for permission on first sign-in.
  Notifications never contain results or diagnoses, only "your report is ready".
- **Reports**: the app shows lab results only after a second person has verified them, and a
  note to discuss results with the doctor. Do not describe the app as giving medical advice.
- Before submitting, test a real Razorpay **test-mode** payment end to end (test keys, webhook
  pointing at a staging server), then switch to live keys.

## 6. Store listing text (edit as needed)

**Name:** Chikitsaalye – UPUMS Patient
**Short description (80 chars):** Book OPD appointments, track your token and see prescriptions.
**Full description:**

> The official patient app of <Hospital>.
> • Sign in with your mobile number — no password needed
> • Book OPD appointments with hospital doctors
> • See your token number and how many patients are ahead of you
> • View visit summaries, diagnoses and prescriptions
> • See your lab and X-ray/scan reports when they are ready, with notifications
> • Pay consultation fees securely online
> • Keep your hospital ID (UHID) on your phone
> Your data is stored securely on the hospital's servers in India and is never sold or used for advertising.

**Screenshots:** phone screenshots of Sign in, Home (UHID card), Booking, Appointment token, Visit summary.
Required sizes: Android phone (min 1080px), iPhone 6.9" (1320×2868) and 6.5". Use demo data, never real patients.

## 7. After release

- Over-the-air fixes (JavaScript only): `npx eas-cli update --branch production`.
- Native changes or new permissions: rebuild and resubmit; version numbers auto-increment.
- Monitor Play Console "Android vitals" and App Store crash reports.
