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
  spend, block, validFrom, expires, free, unlocking, paid, voided,
}: {
  spend?: TreasurySpend; block?: number; validFrom: number; expires: number; free?: string;
  unlocking?: readonly { amount: string | null; ready: boolean }[]; paid?: boolean; voided?: boolean;
}) {
  if (voided) return "Voided";
  if (paid || spend?.status === "attempted") return "Paid";
  if (block !== undefined && block >= expires) return "Expired · not paid";
  if (block !== undefined && block < validFrom) return "Awaiting payout window";
  if (!spend || free === undefined) return "Current status unavailable";
  if (spend.status === "unknown") return "Payment state unavailable";
  if (BigInt(free) >= BigInt(spend.amount)) {
    return spend.status === "failed" ? "Payout failed · retry available" : "Ready for payout";
  }
  const pending = (unlocking ?? []).filter((item) => item.amount !== null && BigInt(item.amount) > BigInt(0));
  if (pending.some((item) => item.ready)) return "Funds unlocked · ready to return to treasury";
  return pending.length ? "Waiting for funds from the pool" : "Insufficient liquid funds";
}
