import type { Bill } from './types';
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

/** "2026-12-14" -> "Mon, 14 Dec 2026" (calendar date, no time-zone shift) */
export function formatDate(date: string): string {
  const [y, m, d] = date.slice(0, 10).split('-').map(Number);
  const wd = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
  return `${DAYS[wd]}, ${d} ${MONTHS[m - 1]} ${y}`;
}

/** "14:30" -> "2:30 PM" */
export function formatTime(time: string): string {
  const [h, m] = time.split(':').map(Number);
  const suffix = h >= 12 ? 'PM' : 'AM';
  return `${((h + 11) % 12) + 1}:${String(m).padStart(2, '0')} ${suffix}`;
}

/** ISO instant -> local date in the device's time zone, "14 Dec 2026" */
export function formatInstantDate(iso: string): string {
  const d = new Date(iso);
  return `${d.getDate()} ${MONTHS[d.getMonth()]} ${d.getFullYear()}`;
}

/** Next `count` calendar dates starting today in the device's time zone (YYYY-MM-DD). */
export function upcomingDates(count: number): string[] {
  const out: string[] = [];
  const now = new Date();
  for (let i = 0; i < count; i++) {
    const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() + i);
    out.push(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`);
  }
  return out;
}

export const STATUS_LABEL: Record<string, string> = {
  SCHEDULED: 'Booked',
  CHECKED_IN: 'Arrived',
  IN_CONSULTATION: 'With doctor',
  COMPLETED: 'Completed',
  CANCELLED: 'Cancelled',
  NO_SHOW: 'Missed',
};

export const titleCase = (s: string) => s.toLowerCase().replace(/(^|[\s_])(\w)/g, (_, sp, c) => `${sp === '_' ? ' ' : sp}${c.toUpperCase()}`);

export const BILL_STATUS: Record<Bill['status'], { label: string; tone: 'info' | 'success' | 'danger' | 'muted' | 'warning' }> = {
  PENDING: { label: 'To pay', tone: 'warning' },
  PARTIALLY_PAID: { label: 'Part paid', tone: 'warning' },
  PAID: { label: 'Paid', tone: 'success' },
  CANCELLED: { label: 'Cancelled', tone: 'muted' },
};
export const rupees = (n: number) => `₹${n.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;


export const ADMISSION_STATUS: Record<string, { label: string; tone: 'info' | 'success' | 'danger' | 'muted' | 'warning' }> = {
  ADMITTED: { label: 'Admitted', tone: 'info' },
  DISCHARGE_INITIATED: { label: 'Discharge in progress', tone: 'warning' },
  DISCHARGED: { label: 'Discharged', tone: 'success' },
  CANCELLED: { label: 'Cancelled', tone: 'muted' },
};
