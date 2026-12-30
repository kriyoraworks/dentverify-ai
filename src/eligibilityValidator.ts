import { z } from 'zod';

export const ClaimInputSchema = z.object({
  patientName: z.string().min(1, 'Patient name is required'),
  subscriberId: z.string().regex(/^[A-Z0-9-]+$/i, 'Invalid Subscriber ID format'),
  payerName: z.string().min(1, 'Insurance payer is required'),
  isPolicyActive: z.boolean(),
  cdtCode: z.string().regex(/^D\d{4}$/i, 'Must be a valid 5-char CDT code (e.g., D0120)'),
  estimatedCost: z.number().positive('Cost must be greater than 0'),
  remainingBenefit: z.number().nonnegative('Remaining benefit cannot be negative'),
  waitingPeriodMonths: z.number().int().nonnegative(),
  monthsEnrolled: z.number().int().nonnegative(),
});

export type ClaimInput = z.infer<typeof ClaimInputSchema>;

export interface ValidationResult {
  status: 'APPROVED' | 'FLAGGED' | 'DENIED';
  patientResponsibility: number;
  insurancePayout: number;
  flags: string[];
}

export function evaluateDentalClaim(data: ClaimInput): ValidationResult {
  const flags: string[] = [];

  if (!data.isPolicyActive) {
    flags.push('CRITICAL: Insurance policy is INACTIVE on date of service.');
  }

  if (data.monthsEnrolled < data.waitingPeriodMonths) {
    flags.push(
      `WAITING_PERIOD: Patient enrolled for ${data.monthsEnrolled}m, plan requires ${data.waitingPeriodMonths}m.`
    );
  }

  if (data.remainingBenefit < data.estimatedCost) {
    flags.push(
      `BENEFIT_CAP: Procedure cost ($${data.estimatedCost}) exceeds remaining annual max ($${data.remainingBenefit}).`
    );
  }

  const insurancePayout =
    data.isPolicyActive && data.monthsEnrolled >= data.waitingPeriodMonths
      ? Math.min(data.estimatedCost, data.remainingBenefit)
      : 0;

  const patientResponsibility = Math.max(0, data.estimatedCost - insurancePayout);

  let status: ValidationResult['status'] = 'APPROVED';
  if (!data.isPolicyActive || data.monthsEnrolled < data.waitingPeriodMonths) {
    status = 'DENIED';
  } else if (flags.length > 0) {
    status = 'FLAGGED';
  }

  return {
    status,
    patientResponsibility,
    insurancePayout,
    flags,
  };
}
