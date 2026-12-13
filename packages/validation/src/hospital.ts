import { z } from 'zod';

const opt = (max: number) => z.string().trim().max(max).optional().nullable();
/** Write-only secret: a value sets it, "" clears it, absent leaves it unchanged. */
const secret = z.string().trim().max(500).optional();

const hospitalFields = {
  name: z.string().trim().min(2).max(200),
  shortName: opt(60),
  legalName: opt(200),
  address: opt(500),
  city: opt(100),
  district: opt(100),
  state: opt(100),
  pincode: z.string().trim().regex(/^\d{6}$/, 'PIN code is 6 digits').optional().nullable().or(z.literal('')),
  phone: opt(30),
  email: z.string().trim().email().max(200).optional().nullable().or(z.literal('')),
  website: opt(200),
  logoUrl: z.string().trim().url().max(500).optional().nullable().or(z.literal('')),
  isActive: z.boolean().optional(),
  uhidPrefix: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z0-9]{2,10}$/, 'UHID prefix is 2-10 letters or digits')
    .optional()
    .nullable(),
  abdmHipId: opt(100),
  abdmHipName: opt(200),
  abdmHiuId: opt(100),
  abdmHfrId: opt(100),
  abdmLockerId: opt(100),
  paymentProvider: z.enum(['none', 'mock', 'razorpay']).optional().nullable(),
  razorpayKeyId: opt(100),
  razorpayKeySecret: secret,
  razorpayWebhookSecret: secret,
  smsProvider: z.enum(['console', 'msg91']).optional().nullable(),
  smsSenderId: opt(20),
  smsAuthKey: secret,
};

export const createHospitalSchema = z.object({
  /** Short permanent code, also the hospital's id (e.g. KGMU-LKO). */
  code: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z0-9][A-Z0-9-]{1,30}$/, 'Code is 2-31 letters, digits or dashes'),
  ...hospitalFields,
});

export const updateHospitalSchema = z.object(hospitalFields).partial();

export const hospitalMemberSchema = z.object({
  userId: z.string().trim().min(1).max(100),
  isDefault: z.boolean().optional(),
});

export type CreateHospitalInput = z.infer<typeof createHospitalSchema>;
export type UpdateHospitalInput = z.infer<typeof updateHospitalSchema>;
