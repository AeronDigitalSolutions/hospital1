import crypto from 'crypto';
import { prisma, Prisma } from '@chikitsaalye/database';

/**
 * A Person is one record per human, shared by every hospital on the platform. Each hospital keeps
 * its own registration (the Patient row: UHID, visits, bills), linked to the Person. The patient
 * app account belongs to the Person, so one sign-in shows every hospital the person is registered at.
 *
 * Matching rules (deliberately strict, because a wrong match would show one person's records to another):
 *  1. ABHA number: the national health ID is verified identity, so the same ABHA number is the same person.
 *  2. Mobile number + date of birth + first name: a shared family phone alone is not enough.
 * Anything else starts a new Person. Merging two Persons later is an explicit admin action.
 */
type Tx = Prisma.TransactionClient | typeof prisma;

export interface PersonFacts {
  firstName: string;
  middleName?: string | null;
  lastName: string;
  gender: string;
  dateOfBirth: Date;
  mobile?: string | null;
  abhaNumber?: string | null;
  abhaAddress?: string | null;
}

/** "+91 98765-43210" / "09876543210" -> "9876543210"; null when not a 10-digit Indian mobile. */
export function mobileKey(raw?: string | null): string | null {
  const ten = (raw ?? '').replace(/\D/g, '').slice(-10);
  return /^[6-9]\d{9}$/.test(ten) ? ten : null;
}

/** "91-1234-5678-9012" -> "91123456789012" */
export function abhaNumberKey(raw?: string | null): string | null {
  const d = (raw ?? '').replace(/\D/g, '');
  return d.length === 14 ? d : null;
}

const sameDay = (a: Date, b: Date) => a.toISOString().slice(0, 10) === b.toISOString().slice(0, 10);

/** Finds the Person these facts belong to, or creates one. Returns its id. */
export async function matchOrCreatePerson(tx: Tx, facts: PersonFacts): Promise<string> {
  const abha = abhaNumberKey(facts.abhaNumber);
  const mobile = mobileKey(facts.mobile);

  if (abha) {
    const byAbha = await tx.person.findUnique({ where: { abhaNumber: abha }, select: { id: true } });
    if (byAbha) return byAbha.id;
  }
  if (mobile) {
    const candidates = await tx.person.findMany({
      where: { mobile, firstName: { equals: facts.firstName.trim(), mode: 'insensitive' } },
      select: { id: true, dateOfBirth: true, abhaNumber: true },
      take: 20,
    });
    // A Person already carrying a DIFFERENT ABHA number is someone else.
    const hit = candidates.find((c) => sameDay(c.dateOfBirth, facts.dateOfBirth) && (!abha || !c.abhaNumber || c.abhaNumber === abha));
    if (hit) {
      if (abha && !hit.abhaNumber) await tx.person.update({ where: { id: hit.id }, data: { abhaNumber: abha } });
      return hit.id;
    }
  }
  const created = await tx.person.create({
    data: {
      id: `psn-${crypto.randomUUID()}`,
      firstName: facts.firstName.trim(),
      middleName: facts.middleName?.trim() || null,
      lastName: facts.lastName.trim(),
      gender: facts.gender as never,
      dateOfBirth: facts.dateOfBirth,
      mobile,
      abhaNumber: abha,
      abhaAddress: facts.abhaAddress ?? null,
    },
    select: { id: true },
  });
  return created.id;
}

/**
 * An ABHA number was verified for a registration. Record it on the Person; when another Person
 * already holds that ABHA number they are the same human, so the registration moves to it.
 */
export async function attachAbhaNumber(tx: Tx, patientId: string, rawAbhaNumber: string, abhaAddress?: string | null): Promise<void> {
  const abha = abhaNumberKey(rawAbhaNumber);
  if (!abha) return;
  const patient = await tx.patient.findUnique({ where: { id: patientId }, select: { personId: true } });
  if (!patient) return;
  const owner = await tx.person.findUnique({ where: { abhaNumber: abha }, select: { id: true } });
  if (owner && owner.id !== patient.personId) {
    await tx.patient.update({ where: { id: patientId }, data: { personId: owner.id } });
    return;
  }
  if (patient.personId && !owner) {
    await tx.person.update({ where: { id: patient.personId }, data: { abhaNumber: abha, ...(abhaAddress ? { abhaAddress } : {}) } });
  }
}
