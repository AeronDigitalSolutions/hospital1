import { prisma } from '@chikitsaalye/database';
import { env } from '@chikitsaalye/config';
import { hashPassword, ROLE_PERMISSIONS_MAP, SYSTEM_ROLES, SYSTEM_PERMISSIONS } from '@chikitsaalye/auth';
import { masterDataService } from '../modules/master-data/master-data.service.js';

/**
 * Idempotent bootstrap of the data the API cannot run without:
 * the hospital organisation row, the permission catalogue and the system roles.
 * Safe to run on every start; it never overwrites changes made by administrators.
 */
export async function ensureCoreReferenceData(): Promise<void> {
  await prisma.hospitalOrganization.upsert({
    where: { id: env.HOSPITAL_CODE },
    update: {},
    create: {
      id: env.HOSPITAL_CODE,
      code: env.HOSPITAL_CODE,
      name: env.HOSPITAL_NAME,
      timezone: env.FACILITY_TIMEZONE,
    },
  });

  const permissionCodes = ['*', ...Object.values(SYSTEM_PERMISSIONS)];
  await prisma.permission.createMany({
    data: permissionCodes.map((code) => {
      const [module, action] = code === '*' ? ['ALL', 'ALL'] : code.split('.');
      return {
        code,
        module: module || 'SYSTEM',
        action: action || 'ALL',
        description: code === '*' ? 'Full access to every module' : `Allows ${action?.toLowerCase()} on ${module?.toLowerCase()}`,
      };
    }),
    skipDuplicates: true,
  });
  const permissions = await prisma.permission.findMany();
  const permissionId = new Map(permissions.map((p) => [p.code, p.id]));

  for (const roleCode of Object.values(SYSTEM_ROLES)) {
    const existing = await prisma.role.findUnique({ where: { code: roleCode } });
    if (existing) continue; // Admin-edited permissions are preserved.
    const defaults = ROLE_PERMISSIONS_MAP[roleCode] || [];
    await prisma.role.create({
      data: {
        code: roleCode,
        name: roleCode
          .split('_')
          .map((w) => w.charAt(0) + w.slice(1).toLowerCase())
          .join(' '),
        description: `Standard system role for ${roleCode}`,
        isSystem: true,
        permissions: {
          create: defaults
            .filter((p) => permissionId.has(p))
            .map((p) => ({ permissionId: permissionId.get(p) as string })),
        },
      },
    });
  }
  await applyPermissionUpgrades();
}

/**
 * Grants permissions introduced in later releases to the system roles that should have them by
 * default, once per installation. Recorded in app_settings so an administrator who later removes
 * a permission does not get it re-added on the next restart.
 */
const PERMISSION_UPGRADES: Array<{ key: string; role: string; permissions: string[] }> = [
  { key: 'perm-upgrade:2026-12-billing-approve', role: SYSTEM_ROLES.HOSPITAL_ADMIN, permissions: [SYSTEM_PERMISSIONS.BILLING_APPROVE] },
  // The pharmacy counter collects payment for the medicines it dispenses.
  { key: 'perm-upgrade:2026-12-ipd-admit-doctor', role: SYSTEM_ROLES.DOCTOR, permissions: [SYSTEM_PERMISSIONS.IPD_ADMIT] },
  { key: 'perm-upgrade:2026-12-ipd-admit-desk', role: SYSTEM_ROLES.REGISTRATION_DESK, permissions: [SYSTEM_PERMISSIONS.IPD_ADMIT] },
  { key: 'perm-upgrade:2026-12-ipd-admin', role: SYSTEM_ROLES.HOSPITAL_ADMIN, permissions: [SYSTEM_PERMISSIONS.IPD_ACCESS, SYSTEM_PERMISSIONS.IPD_ADMIT] },
  // Emergency: the desk registers arrivals (including unknown patients); admin oversight.
  { key: 'perm-upgrade:2026-12-er-desk', role: SYSTEM_ROLES.REGISTRATION_DESK, permissions: [SYSTEM_PERMISSIONS.EMERGENCY_ACCESS] },
  { key: 'perm-upgrade:2026-12-er-admin', role: SYSTEM_ROLES.HOSPITAL_ADMIN, permissions: [SYSTEM_PERMISSIONS.EMERGENCY_ACCESS] },
  // Operation theatre and ICU: clinicians work in both; OT / ICU staff read the inpatient chart.
  { key: 'perm-upgrade:2026-12-ot-icu-doctor', role: SYSTEM_ROLES.DOCTOR, permissions: [SYSTEM_PERMISSIONS.OT_ACCESS, SYSTEM_PERMISSIONS.ICU_ACCESS] },
  { key: 'perm-upgrade:2026-12-ot-icu-nurse', role: SYSTEM_ROLES.NURSE, permissions: [SYSTEM_PERMISSIONS.OT_ACCESS, SYSTEM_PERMISSIONS.ICU_ACCESS] },
  { key: 'perm-upgrade:2026-12-ot-icu-admin', role: SYSTEM_ROLES.HOSPITAL_ADMIN, permissions: [SYSTEM_PERMISSIONS.OT_ACCESS, SYSTEM_PERMISSIONS.ICU_ACCESS] },
  { key: 'perm-upgrade:2026-12-ot-staff-ipd', role: SYSTEM_ROLES.OT_STAFF, permissions: [SYSTEM_PERMISSIONS.IPD_ACCESS] },
  { key: 'perm-upgrade:2026-12-icu-staff-nursing', role: SYSTEM_ROLES.ICU_STAFF, permissions: [SYSTEM_PERMISSIONS.IPD_ACCESS, SYSTEM_PERMISSIONS.NURSING_ACCESS] },
  { key: 'perm-upgrade:2026-12-pharmacy-counter', role: SYSTEM_ROLES.PHARMACIST, permissions: [SYSTEM_PERMISSIONS.BILLING_READ, SYSTEM_PERMISSIONS.BILLING_COLLECT] },
];

async function applyPermissionUpgrades() {
  for (const up of PERMISSION_UPGRADES) {
    const done = await prisma.appSetting.findUnique({ where: { key: up.key } });
    if (done) continue;
    const role = await prisma.role.findUnique({ where: { code: up.role } });
    const perms = await prisma.permission.findMany({ where: { code: { in: up.permissions } } });
    if (role) {
      await prisma.rolePermission.createMany({
        data: perms.map((p) => ({ roleId: role.id, permissionId: p.id })),
        skipDuplicates: true,
      });
    }
    await prisma.appSetting.create({ data: { key: up.key, value: new Date().toISOString() } });
  }
}

/** Inserts the default UPUMS master catalogue (departments, wards, beds, tariffs...) if missing. */
export async function ensureMasterCatalogue(): Promise<void> {
  await masterDataService.seedDefaults();

  // Operation theatres (the emergency theatre takes unplanned cases round the clock).
  await prisma.operationTheatre.createMany({
    data: [
      { id: 'ot-1', code: 'OT-1', name: 'OT 1 — General Surgery' },
      { id: 'ot-2', code: 'OT-2', name: 'OT 2 — Orthopaedics' },
      { id: 'ot-3', code: 'OT-3', name: 'OT 3 — Emergency', isEmergency: true },
    ],
    skipDuplicates: true,
  });

  // Result templates (parameters, units, adult reference and critical limits) for seeded lab tests.
  // These are common adult defaults: the laboratory must review and adjust them to its own
  // validated ranges (Administration -> master data) before clinical use.
  const P = (investigationId: string, rows: Array<[string, string | null, number | null, number | null, number | null, number | null, string | null]>) =>
    rows.map(([name, unit, refLow, refHigh, criticalLow, criticalHigh, refText], i) => ({
      investigationId, name, unit, refLow, refHigh, criticalLow, criticalHigh, refText, sortOrder: i,
    }));
  const templates = [
    ...P('inv-cbc', [
      ['Haemoglobin', 'g/dL', 12, 17, 7, 20, null],
      ['Total leucocyte count', '/µL', 4000, 11000, 2000, 30000, null],
      ['Platelet count', '/µL', 150000, 450000, 20000, 1000000, null],
      ['Haematocrit (PCV)', '%', 36, 50, 20, 60, null],
    ]),
    ...P('inv-lft', [
      ['Bilirubin, total', 'mg/dL', 0.3, 1.2, null, 15, null],
      ['SGOT (AST)', 'U/L', 5, 40, null, null, null],
      ['SGPT (ALT)', 'U/L', 7, 56, null, null, null],
      ['Alkaline phosphatase', 'U/L', 44, 147, null, null, null],
      ['Albumin', 'g/dL', 3.5, 5, 1.5, null, null],
    ]),
    ...P('inv-kft', [
      ['Urea', 'mg/dL', 15, 40, null, 200, null],
      ['Creatinine', 'mg/dL', 0.6, 1.2, null, 10, null],
      ['Sodium', 'mmol/L', 135, 145, 120, 160, null],
      ['Potassium', 'mmol/L', 3.5, 5.1, 2.5, 6.5, null],
    ]),
    ...P('inv-urine-re', [
      ['Colour', null, null, null, null, null, 'Pale yellow'],
      ['Protein', null, null, null, null, null, 'Nil'],
      ['Sugar', null, null, null, null, null, 'Nil'],
      ['Pus cells', '/hpf', 0, 5, null, null, null],
    ]),
  ];
  const existingInv = new Set((await prisma.investigationMaster.findMany({ select: { id: true } })).map((i) => i.id));
  await prisma.investigationParameter.createMany({
    data: templates.filter((t) => existingInv.has(t.investigationId)),
    skipDuplicates: true,
  });

  // Default OPD timetable for the seeded doctors (Mon-Sat 09:00-13:00, 15-minute slots),
  // only if a doctor has no timetable yet. Administrators edit it under Appointments.
  for (const doctorId of ['doc-sharma', 'doc-gupta']) {
    const exists = await prisma.doctorProfile.findUnique({ where: { id: doctorId } });
    if (!exists) continue;
    const hasSchedule = await prisma.doctorSchedule.count({ where: { doctorProfileId: doctorId } });
    if (hasSchedule) continue;
    await prisma.doctorSchedule.createMany({
      data: [1, 2, 3, 4, 5, 6].map((dayOfWeek) => ({
        doctorProfileId: doctorId,
        dayOfWeek,
        startTime: '09:00',
        endTime: '13:00',
        slotMinutes: 15,
        patientsPerSlot: 1,
      })),
    });
  }
}

/**
 * Creates the first Super Admin from INITIAL_ADMIN_* environment variables, only if no
 * Super Admin exists yet. There is no hardcoded default password.
 */
export async function ensureInitialAdmin(): Promise<'created' | 'exists' | 'skipped'> {
  const superAdminRole = await prisma.role.findUnique({ where: { code: SYSTEM_ROLES.SUPER_ADMIN } });
  if (!superAdminRole) throw new Error('Run ensureCoreReferenceData() first');

  const existing = await prisma.userRole.count({ where: { roleId: superAdminRole.id } });
  if (existing > 0) return 'exists';

  const username = process.env.INITIAL_ADMIN_USERNAME;
  const email = process.env.INITIAL_ADMIN_EMAIL;
  const password = process.env.INITIAL_ADMIN_PASSWORD;
  if (!username || !email || !password) return 'skipped';
  if (password.length < 12) {
    throw new Error('INITIAL_ADMIN_PASSWORD must be at least 12 characters');
  }

  await prisma.user.create({
    data: {
      organizationId: env.HOSPITAL_CODE,
      username,
      email: email.toLowerCase(),
      fullName: process.env.INITIAL_ADMIN_FULL_NAME || 'System Administrator',
      passwordHash: await hashPassword(password),
      status: 'ACTIVE',
      department: 'Administration',
      designation: 'System Administrator',
      userRoles: { create: [{ roleId: superAdminRole.id }] },
    },
  });
  return 'created';
}

/**
 * Demo / test accounts. NEVER available in production. Password comes from
 * DEMO_USER_PASSWORD (defaults to a well-known value because these accounts are
 * only for local development and automated tests).
 */
export async function ensureDemoFixtures(): Promise<void> {
  if (env.NODE_ENV === 'production') {
    throw new Error('Refusing to create demo accounts in production');
  }
  const password = process.env.DEMO_USER_PASSWORD || 'Hospital@123';
  const passwordHash = await hashPassword(password);

  // Demo patients that the demo patient-portal accounts are linked to.
  const demoPatients = [
    { id: 'patient_ramesh_id', uhid: 'DEMO-RAMESH', firstName: 'Ramesh', lastName: 'Verma', gender: 'MALE' as const, dob: '1975-04-12' },
    { id: 'patient_priya_id', uhid: 'DEMO-PRIYA', firstName: 'Priya', lastName: 'Singh', gender: 'FEMALE' as const, dob: '1990-09-23' },
  ];
  for (const p of demoPatients) {
    await prisma.patient.upsert({
      where: { id: p.id },
      update: {},
      create: {
        id: p.id,
        organizationId: env.HOSPITAL_CODE,
        uhid: p.uhid,
        firstName: p.firstName,
        lastName: p.lastName,
        gender: p.gender,
        dateOfBirth: new Date(p.dob),
      },
    });
  }

  const users: Array<{
    id: string;
    username: string;
    email: string;
    fullName: string;
    role: string;
    status?: 'ACTIVE' | 'SUSPENDED' | 'DISABLED';
    department?: string;
    designation?: string;
    patientId?: string;
  }> = [
    { id: 'usr_super_admin', username: 'superadmin', email: 'superadmin@chikitsaalye.org', fullName: 'Super Administrator', role: SYSTEM_ROLES.SUPER_ADMIN, department: 'Administration' },
    { id: 'usr_hospital_admin', username: 'hospitaladmin', email: 'admin@chikitsaalye.org', fullName: 'Hospital Administrator', role: SYSTEM_ROLES.HOSPITAL_ADMIN, department: 'Governance & Operations' },
    { id: 'usr_doctor_sharma', username: 'dr.sharma', email: 'dr.sharma@chikitsaalye.org', fullName: 'Dr. S. K. Sharma', role: SYSTEM_ROLES.DOCTOR, department: 'General Medicine' },
    { id: 'usr_nurse_anita', username: 'nurse.anita', email: 'nurse.anita@chikitsaalye.org', fullName: 'Sister Anita Verma', role: SYSTEM_ROLES.NURSE, department: 'Emergency & Triage' },
    { id: 'usr_reg_desk', username: 'reg.desk', email: 'reception@chikitsaalye.org', fullName: 'Vikas Kumar', role: SYSTEM_ROLES.REGISTRATION_DESK, department: 'Central Registration Desk' },
    { id: 'usr_lab_tech', username: 'lab.tech', email: 'lab.tech@chikitsaalye.org', fullName: 'Vikram Singh (Lab Technologist)', role: SYSTEM_ROLES.LAB_TECHNICIAN, department: 'Pathology' },
    { id: 'usr_lab_senior', username: 'lab.senior', email: 'lab.senior@chikitsaalye.org', fullName: 'Dr. Neha Rastogi (Pathologist)', role: SYSTEM_ROLES.LAB_TECHNICIAN, department: 'Pathology' },
    { id: 'usr_radiologist', username: 'dr.radiology', email: 'radiology@chikitsaalye.org', fullName: 'Dr. Arun Mehta (Radiologist)', role: SYSTEM_ROLES.RADIOLOGIST, department: 'Radiodiagnosis' },
    { id: 'usr_pharmacist', username: 'pharmacist', email: 'pharmacy@chikitsaalye.org', fullName: 'Manoj Yadav (Pharmacist)', role: SYSTEM_ROLES.PHARMACIST, department: 'Pharmacy' },
    { id: 'usr_md_office', username: 'md.office', email: 'md.office@chikitsaalye.org', fullName: 'Medical Superintendent (Office)', role: SYSTEM_ROLES.HOSPITAL_LEADERSHIP, department: 'Hospital Administration' },
    { id: 'usr_billing_op', username: 'billing.user', email: 'billing@chikitsaalye.org', fullName: 'Rajesh Gupta', role: SYSTEM_ROLES.BILLING_OPERATOR, department: 'Central Cashier & Billing' },
    { id: 'usr_patient_ramesh', username: 'patient.ramesh', email: 'ramesh.verma@example.com', fullName: 'Ramesh Verma', role: SYSTEM_ROLES.PATIENT, patientId: 'patient_ramesh_id' },
    { id: 'usr_patient_priya', username: 'patient.priya', email: 'priya.singh@example.com', fullName: 'Priya Singh', role: SYSTEM_ROLES.PATIENT, patientId: 'patient_priya_id' },
    { id: 'usr_suspended_doc', username: 'suspended.user', email: 'suspended@chikitsaalye.org', fullName: 'Suspended Clinician', role: SYSTEM_ROLES.DOCTOR, status: 'SUSPENDED', department: 'Surgery' },
    { id: 'usr_disabled_staff', username: 'disabled.user', email: 'disabled@chikitsaalye.org', fullName: 'Disabled Staff Member', role: SYSTEM_ROLES.REGISTRATION_DESK, status: 'DISABLED', department: 'Housekeeping' },
  ];

  const roles = await prisma.role.findMany();
  const roleId = new Map(roles.map((r) => [r.code, r.id]));

  for (const u of users) {
    await prisma.user.upsert({
      where: { id: u.id },
      update: { passwordHash, status: u.status || 'ACTIVE', failedLoginAttempts: 0, lockoutUntil: null },
      create: {
        id: u.id,
        organizationId: env.HOSPITAL_CODE,
        username: u.username,
        email: u.email,
        fullName: u.fullName,
        passwordHash,
        status: u.status || 'ACTIVE',
        department: u.department || null,
        designation: u.designation || null,
        patientId: u.patientId || null,
      },
    });
    await prisma.userRole.upsert({
      where: { userId_roleId: { userId: u.id, roleId: roleId.get(u.role) as string } },
      update: {},
      create: { userId: u.id, roleId: roleId.get(u.role) as string },
    });
  }
}
