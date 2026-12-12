import { redirect } from 'next/navigation';

// The workstation starts at the patient registry. (Patients are forwarded to their own
// record from there; signed-out users are sent to the login page by the app shell.)
export default function HomePage() {
  redirect('/patients');
}
