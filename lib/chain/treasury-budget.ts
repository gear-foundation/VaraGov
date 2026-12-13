import type { TreasurySpend } from "./treasury-spend";

type BalanceOption = { isSome: boolean; unwrap(): { toString(): string } };

export type TreasuryBudget = {
  policy: "unsupported" | "inactive" | "active";
  liquid: string;
  commitments: string | null;
  protectedReserve: string | null;
  headroom: string | null;
};

export function treasuryBudget(
  account: { free: bigint; frozen: bigint; reserved: bigint; existentialDeposit: bigint },
  reserve: BalanceOption | undefined,
  outstanding: BalanceOption | undefined,
  spends: readonly TreasurySpend[],
  block: number,
): TreasuryBudget {
  const policy = reserve === undefined ? "unsupported" : reserve.isSome ? "active" : "inactive";
  const protectedReserve = reserve?.isSome ? reserve.unwrap().toString() : null;
  const { free, frozen, reserved, existentialDeposit } = account;
  // Preserve the treasury account and respect freezes regardless of settlement support.
  const frozenFree = frozen - reserved;
  const available = free - (frozenFree > existentialDeposit ? frozenFree : existentialDeposit);
  const liquid = available > BigInt(0) ? available : BigInt(0);
  const commitments = policy === "unsupported"
    ? spends.reduce((sum, spend) => spend.expireAt > block && spend.status !== "attempted" ? sum + BigInt(spend.amount) : sum, BigInt(0)).toString()
    : outstanding?.isSome ? outstanding.unwrap().toString() : null;
  const headroom = commitments === null ? null : (liquid - BigInt(commitments) - BigInt(protectedReserve ?? 0)).toString();
  return { policy, liquid: liquid.toString(), commitments, protectedReserve, headroom };
}

export function poolUnlockingTotal(unlocking: readonly { amount: string | null }[] = []) {
  let total = BigInt(0);
  for (const { amount } of unlocking) {
    if (amount === null) return null;
    total += BigInt(amount);
  }
  return total;
}

export function treasuryFundsAfterCommitments({ budget, pool, poolUnavailable }: {
  budget: Pick<TreasuryBudget, "liquid" | "commitments">;
  pool: { balance: string; unlocking: readonly { amount: string | null }[] } | null;
  poolUnavailable: boolean;
}) {
  if (poolUnavailable || budget.commitments === null) return null;
  const unlocking = poolUnlockingTotal(pool?.unlocking);
  if (unlocking === null) return null;
  return BigInt(budget.liquid) + BigInt(pool?.balance ?? 0) + unlocking - BigInt(budget.commitments);
}

export function payoutShortfall(budget: TreasuryBudget, amount: string) {
  const zero = BigInt(0);
  const liquidGap = BigInt(amount) - BigInt(budget.liquid);
  const shortfall = liquidGap > zero ? liquidGap : zero;
  if (budget.policy !== "active") return shortfall;
  if (budget.headroom === null) return null;
  // Paying an existing spend reduces both liquid funds and commitments, not headroom.
  const settlementGap = -BigInt(budget.headroom);
  return settlementGap > shortfall ? settlementGap : shortfall;
}
