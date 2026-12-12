import { env } from '@chikitsaalye/config';

/**
 * Calendar and clock helpers in the hospital's own time zone (FACILITY_TIMEZONE,
 * default Asia/Kolkata), independent of the server's time zone.
 */
const TZ = env.FACILITY_TIMEZONE;

function parts(instant: Date) {
  const fmt = new Intl.DateTimeFormat('en-CA', {
    timeZone: TZ,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  });
  const p = Object.fromEntries(fmt.formatToParts(instant).map((x) => [x.type, x.value]));
  return {
    date: `${p.year}-${p.month}-${p.day}`,
    hour: Number(p.hour),
    minute: Number(p.minute),
    second: Number(p.second),
  };
}

/** Facility-local date (YYYY-MM-DD) of an instant; defaults to now. */
export function localDate(instant: Date = new Date()): string {
  return parts(instant).date;
}

/** Minutes the facility clock is ahead of UTC at the given instant. */
function offsetMinutes(instant: Date): number {
  const p = parts(instant);
  const asUtc = Date.UTC(
    Number(p.date.slice(0, 4)),
    Number(p.date.slice(5, 7)) - 1,
    Number(p.date.slice(8, 10)),
    p.hour,
    p.minute,
    p.second
  );
  return Math.round((asUtc - Math.floor(instant.getTime() / 1000) * 1000) / 60000);
}

/** UTC instant for a facility-local date ("2026-12-14") and time ("09:30"). */
export function localDateTimeToInstant(date: string, time: string): Date {
  const [y, m, d] = date.split('-').map(Number);
  const [hh, mm] = time.split(':').map(Number);
  const guess = new Date(Date.UTC(y, m - 1, d, hh, mm));
  const first = new Date(guess.getTime() - offsetMinutes(guess) * 60000);
  // Second pass handles a DST boundary between the guess and the result.
  return new Date(guess.getTime() - offsetMinutes(first) * 60000);
}

/** Day of week (0 = Sunday) of a YYYY-MM-DD calendar date. */
export function dayOfWeek(date: string): number {
  const [y, m, d] = date.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
}

/** A YYYY-MM-DD date as a Date suitable for Prisma @db.Date columns. */
export function dateOnly(date: string): Date {
  return new Date(`${date}T00:00:00.000Z`);
}

export function addDays(date: string, days: number): string {
  const d = dateOnly(date);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export function toMinutes(time: string): number {
  const [h, m] = time.split(':').map(Number);
  return h * 60 + m;
}

export function fromMinutes(total: number): string {
  return `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`;
}

export const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
export const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
