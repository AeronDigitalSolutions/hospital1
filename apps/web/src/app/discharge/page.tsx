import { redirect } from 'next/navigation';

/** Discharges are worked from the inpatient list filtered to "discharge in progress". */
export default function DischargePage() {
  redirect('/ipd?view=discharge');
}
