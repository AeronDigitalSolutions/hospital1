import type { Metadata } from 'next';

export const metadata: Metadata = { title: 'Delete your account — Chikitsaalye' };

/* Public page required by Google Play: explains how to delete an account and what is kept. */
const CONTACT = '[Hospital support email and phone]';

export default function AccountDeletionPage() {
  return (
    <main className="max-w-3xl mx-auto px-4 py-10 text-slate-800 leading-relaxed text-sm">
      <h1 className="text-2xl font-bold mb-4">Delete your Chikitsaalye account</h1>

      <h2 className="text-lg font-semibold mt-4 mb-1">In the app</h2>
      <ol className="list-decimal ml-5 space-y-1">
        <li>Open the Chikitsaalye app and sign in.</li>
        <li>Go to <b>Profile</b> → <b>Delete my account</b>.</li>
        <li>Type <b>DELETE</b> and confirm.</li>
      </ol>

      <h2 className="text-lg font-semibold mt-4 mb-1">Without the app</h2>
      <p>
        Contact {CONTACT} from your registered mobile number, or visit the registration desk with an ID proof, and ask
        for your app account to be deleted. We complete requests within 7 days.
      </p>

      <h2 className="text-lg font-semibold mt-4 mb-1">What is deleted</h2>
      <p>Your app login, your active sessions on all devices, and pending sign-in codes are deleted immediately.</p>

      <h2 className="text-lg font-semibold mt-4 mb-1">What is kept, and why</h2>
      <p>
        Your hospital medical record (UHID, appointments, visits, prescriptions and reports) and the security audit log
        are kept, because hospitals are required by law to retain medical records. You can still receive treatment, and
        you can sign up again later with the same mobile number to see your record.
      </p>
    </main>
  );
}
