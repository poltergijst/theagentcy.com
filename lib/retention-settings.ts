// How long we keep data. Proposals: a lawyer still has to confirm them.
// The 7 years is the Dutch rule for invoices.
export const RETENTION = {
  /** A chat without an order, counted from the last message. */
  unpaidDays: 30,
  /** A paid project, counted from its end. Longer when its hosting ends later. */
  paidMonths: 12,
  /** Payments and the record of what was agreed, counted from the end of that calendar year. */
  proofYears: 7,
  /** Chat counts, with a hashed IP address. */
  countDays: 2,
  /** Links that open a job on another device, counted from when they stop working. */
  linkDays: 1,
};
