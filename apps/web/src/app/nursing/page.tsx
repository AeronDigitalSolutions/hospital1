import { redirect } from 'next/navigation';

/** Nursing work (MAR, nursing notes, vitals) lives on the inpatient chart; start from the admitted list. */
export default function NursingPage() {
  redirect('/ipd?view=list');
}
