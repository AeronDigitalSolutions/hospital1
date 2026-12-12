import { z } from 'zod';

export const pharmacyDispenseSchema = z.object({
  prescriptionId: z.string().uuid(),
  patientId: z.string().uuid(),
  pharmacistId: z.string().min(1),
  items: z.array(
    z.object({
      medicineName: z.string().min(1),
      batchNumber: z.string().min(1),
      quantity: z.number().int().min(1),
      unitPrice: z.number().min(0),
    })
  ).min(1, 'At least one medicine to dispense'),
});

export type PharmacyDispenseInput = z.infer<typeof pharmacyDispenseSchema>;

export const ipdAdmissionSchema = z.object({
  patientId: z.string().uuid('Valid patient ID is required'),
  encounterId: z.string().uuid('Encounter ID is required'),
  departmentId: z.string().min(1, 'Department is required'),
  admittingDoctorId: z.string().min(1, 'Admitting clinician is required'),
  wardId: z.string().min(1, 'Ward is required'),
  roomId: z.string().optional().nullable(),
  bedId: z.string().min(1, 'Bed is required'),
  reason: z.string().min(2, 'Admission diagnosis or reason is required'),
});

export type IpdAdmissionInput = z.infer<typeof ipdAdmissionSchema>;

export const createInvoiceSchema = z.object({
  patientId: z.string().uuid(),
  encounterId: z.string().uuid().optional().nullable(),
  schemeCode: z.string().optional().nullable(),
  discountAmount: z.number().min(0).default(0),
  items: z.array(
    z.object({
      serviceName: z.string().min(1),
      tariffCode: z.string().optional().nullable(),
      unitPrice: z.number().min(0),
      quantity: z.number().int().min(1).default(1),
    })
  ).min(1, 'At least one invoice line item is required'),
});

export type CreateInvoiceInput = z.infer<typeof createInvoiceSchema>;

export const createPaymentSchema = z.object({
  invoiceId: z.string().uuid(),
  amount: z.number().min(1, 'Payment amount must be greater than 0'),
  paymentMethod: z.enum(['CASH', 'CARD', 'UPI', 'SCHEME_PMJAY', 'TPA_INSURANCE']),
  transactionReference: z.string().optional().nullable(),
  collectedById: z.string().min(1),
});

export type CreatePaymentInput = z.infer<typeof createPaymentSchema>;
