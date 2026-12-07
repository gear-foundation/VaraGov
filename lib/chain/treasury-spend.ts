import { payoutShortfall, type TreasuryBudget } from "./treasury-budget";

export type TreasurySpend = {
  index: number;
  amount: string;
  beneficiary: string;
  validFrom: number;
  expireAt: number;
  status: "pending" | "failed" | "attempted" | "unknown";
};

export function readSpend(index: number, value: unknown): TreasurySpend {
  const spend = value as { amount: { toString(): string }; beneficiary: { toString(): string }; validFrom: { toNumber(): number }; expireAt: { toNumber(): number }; status: { type: string } };
  const status = spend.status.type.toLowerCase();
  return {
    index, amount: spend.amount.toString(), beneficiary: spend.beneficiary.toString(),
    validFrom: spend.validFrom.toNumber(), expireAt: spend.expireAt.toNumber(),
    status: status === "pending" || status === "failed" || status === "attempted" ? status : "unknown",
  };
}

export function canClaim(spend: TreasurySpend, block: number) {
  return (spend.status === "pending" || spend.status === "failed") && block >= spend.validFrom && block < spend.expireAt;
}

export function latestSpendPayment<T extends { kind: string; spendIndex: number | null }>(events: readonly T[], index: number | null) {
  return index === null ? undefined : events.find((event) => event.spendIndex === index &&
    (event.kind === "Paid" || event.kind === "PaymentFailed" || event.kind === "AssetSpendVoided"));
}

export function payoutState({
  spend, block, validFrom, expires, budget, unlocking, paid, voided,
}: {
  spend?: TreasurySpend; block?: number; validFrom: number; expires: number; budget?: TreasuryBudget;
  unlocking?: readonly { amount: string | null; ready: boolean }[]; paid?: boolean; voided?: boolean;
}) {
  if (voided) return "Voided";
  if (paid || spend?.status === "attempted") return "Paid";
  if (block !== undefined && block >= expires) return "Expired · not paid";
  if (block !== undefined && block < validFrom) return "Awaiting payout window";
  if (!spend || !budget) return "Current status unavailable";
  if (spend.status === "unknown") return "Payment state unavailable";
  const shortfall = payoutShortfall(budget, spend.amount);
  const zero = BigInt(0);
  if (shortfall === null) return "Settlement coverage unavailable";
  if (shortfall === zero) {
    return spend.status === "failed" ? "Payout failed · retry available" : "Ready for payout";
  }
  let ready = zero;
  let pending = zero;
  for (const item of unlocking ?? []) {
    if (item.amount === null) continue;
    const amount = BigInt(item.amount);
    if (item.ready) ready += amount;
    else pending += amount;
  }
  if (ready >= shortfall) return "Funds unlocked · ready to return to treasury";
  if (ready + pending >= shortfall) return "Waiting for funds from the pool";
  return budget.policy === "active" ? "Settlement shortfall" : "Insufficient liquid funds";
}
