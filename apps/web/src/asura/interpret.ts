export type PerPaymentCapEdit = {
  type: "per_payment_cap";
  currency: string;
  amount: string;
  scope: "PAYMENT" | "REFUND" | "PAYMENT_AND_REFUND";
};

export function interpretCap(edit: PerPaymentCapEdit): string {
  const scope = edit.scope === "PAYMENT_AND_REFUND" ? "payments and refunds"
    : edit.scope === "REFUND" ? "refunds" : "payments";
  const unit = edit.scope === "REFUND" ? "refund" : "payment";
  return `cap ${edit.currency} ${scope} at ${edit.amount} per ${unit}`;
}

export function composeClarification(original: string, answer: string): string {
  return `${original.trim()}\nOwner answer: ${answer.trim()}`;
}
