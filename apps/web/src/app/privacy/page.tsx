import type { Metadata } from 'next';

export const metadata: Metadata = { title: 'Privacy Policy — Chikitsaalye' };

/*
 * DRAFT privacy policy for the Chikitsaalye patient app and portal.
 * The hospital's legal / compliance team must review it and fill in the [bracketed] items
 * before the app is submitted to Google Play or the App Store.
 */
const ORG = '[Hospital legal name, e.g. Uttar Pradesh University of Medical Sciences, Saifai]';
const GRIEVANCE = '[Name, designation, email and phone of the Grievance Officer / Data Protection contact]';
const UPDATED = '[Date of last update]';

export default function PrivacyPolicyPage() {
  return (
    <main className="max-w-3xl mx-auto px-4 py-10 text-slate-800 leading-relaxed">
      <h1 className="text-2xl font-bold mb-1">Privacy Policy</h1>
      <p className="text-sm text-slate-500 mb-6">Chikitsaalye patient app and hospital portal · Last updated {UPDATED}</p>

      <Section title="Who we are">
        This app is operated by {ORG} (“the hospital”, “we”). We are the Data Fiduciary for the personal data described
        here under India’s Digital Personal Data Protection Act, 2023.
      </Section>

      <Section title="What we collect">
        <ul className="list-disc ml-5 space-y-1">
          <li><b>Identity and contact:</b> name, gender, date of birth, mobile number, optional email.</li>
          <li><b>Hospital record:</b> UHID, appointments, visits, vital signs, diagnoses, prescriptions and other information recorded by your care team.</li>
          <li><b>Optional identifiers:</b> ABHA number if you or the registration desk add it.</li>
          <li><b>Security data:</b> sign-in times, IP address and device type, kept in an audit log to protect your record.</li>
        </ul>
        We do not collect your location, contacts, photos, camera or microphone, and the app contains no advertising or
        third-party tracking.
      </Section>

      <Section title="Why we use it">
        To identify you, create and maintain your medical record, book and manage appointments, show you your own visits
        and prescriptions, send you sign-in codes, and keep the system secure. We process this data with your consent,
        which you give when you create your record, and to provide medical care and meet legal obligations.
      </Section>

      <Section title="Who can see it">
        Hospital staff involved in your care, according to their role. We share data only with service providers needed to
        run the service (for example the SMS provider that delivers sign-in codes, and the hosting provider), under
        contracts that require confidentiality, or where the law requires it. We never sell your data.
      </Section>

      <Section title="How long we keep it">
        Medical records are retained for the periods required by Indian law and medical regulations. If you delete your
        app account, your login is deleted immediately, but your hospital medical record is retained as required by law.
      </Section>

      <Section title="Security">
        Data is encrypted in transit (HTTPS) and stored on servers in India. Access is limited by role and every access to
        patient records is logged. Sign-in uses one-time codes; your session is stored in your phone’s secure storage.
      </Section>

      <Section title="Your rights">
        You can see your record in the app, ask us to correct inaccurate information (at the registration desk or by
        contacting us), withdraw consent for future processing, delete your app account at any time (Profile → Delete my
        account, or see <a className="text-blue-700 underline" href="/account-deletion">account deletion</a>), and raise a
        grievance. You may also complain to the Data Protection Board of India.
      </Section>

      <Section title="Children">
        Records for patients under 18 should be created and managed by a parent or guardian.
      </Section>

      <Section title="Contact and grievances">{GRIEVANCE}</Section>

      <Section title="Changes">
        We will post changes to this policy here and, for significant changes, notify you in the app.
      </Section>
    </main>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="mb-5">
      <h2 className="text-lg font-semibold mb-1">{title}</h2>
      <div className="text-sm">{children}</div>
    </section>
  );
}
