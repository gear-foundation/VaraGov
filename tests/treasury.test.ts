import { test } from "node:test";
import assert from "node:assert/strict";
import { BN } from "@polkadot/util";
import { TypeRegistry } from "@polkadot/types/create";
import { poolBondedAccount, proposalSummary, requiredSupport, selectSpendTrack, spendLimits, TREASURY_ADDRESS } from "../lib/chain/treasury";
import { canClaim, latestSpendPayment, payoutState } from "../lib/chain/treasury-spend";
import { payoutShortfall, treasuryBudget, treasuryFundsAfterCommitments } from "../lib/chain/treasury-budget";
import { decodeCallTree } from "../lib/chain/call-decoder";
import type { TrackInfo } from "../lib/chain/tracks";
import type { ApiPromise } from "@polkadot/api";
import type { PalletNominationPoolsPoolMember, PalletNominationPoolsSubPools } from "@polkadot/types/lookup";
import { estimatedDate, readChainClock } from "../lib/chain/chain-clock";
import { poolUnlocking } from "../lib/server/treasury";

test("bonded pool accounts use the SCALE-encoded pool ID", () => {
  assert.equal(
    poolBondedAccount("0x70792f6e6f706c73", 96),
    "0x6d6f646c70792f6e6f706c730060000000000000000000000000000000000000",
  );
});

test("withdrawals match separately decoded era keys and account for merged pools", () => {
  const registry = new TypeRegistry();
  registry.register({
    UnbondPool: { points: "u128", balance: "u128" },
    SubPools: { noEra: "UnbondPool", withEra: "BTreeMap<u32,UnbondPool>" },
  });
  const amount = "100000000000000000";
  const unbondingEras = registry.createType<PalletNominationPoolsPoolMember["unbondingEras"]>(
    "BTreeMap<u32,u128>", { 2497: "2", 2512: amount },
  );
  const pools = registry.createType<PalletNominationPoolsSubPools>("SubPools", {
    noEra: { points: "6", balance: "9" },
    withEra: { 2512: { points: amount, balance: amount } },
  });
  assert.deepEqual(poolUnlocking(unbondingEras, pools, 2499), [
    { era: 2497, ready: true, amount: "3" },
    { era: 2512, ready: false, amount },
  ]);
});

test("grant coverage counts liquid, staked and unlocking funds minus commitments", () => {
  const snapshot = {
    budget: { liquid: "109000000000000000", commitments: "10000000000000000" },
    pool: { balance: "3200000000000000000", unlocking: [{ amount: "100000000000000000" }] },
    poolUnavailable: false,
  };
  assert.equal(treasuryFundsAfterCommitments(snapshot), BigInt("3399000000000000000"));
  assert.equal(treasuryFundsAfterCommitments({ ...snapshot, pool: null }), BigInt("99000000000000000"));
  assert.equal(treasuryFundsAfterCommitments({ ...snapshot, poolUnavailable: true }), null);
  assert.equal(treasuryFundsAfterCommitments({ ...snapshot, budget: { ...snapshot.budget, commitments: null } }), null);
  assert.equal(treasuryFundsAfterCommitments({
    ...snapshot, pool: { ...snapshot.pool, unlocking: [{ amount: null }] },
  }), null);
});

test("the block clock skips an uninitialized genesis timestamp", async () => {
  const firstBlockAt = Date.UTC(2026, 11, 4);
  const api = {
    at: async (hash: string) => ({
      query: { timestamp: { now: async () => hash === "0" ? 0 : firstBlockAt + (Number(hash) - 1) * 3_000 } },
    }),
    rpc: { chain: { getBlockHash: async (block: number) => String(block) } },
  } as unknown as ApiPromise;
  const clock = await readChainClock(api, "901", 901);
  assert.equal(clock.msPerBlock, 3_000);
  assert.equal(estimatedDate(clock, 4_885)?.getTime(), firstBlockAt + 4_884 * 3_000);
  assert.equal((await readChainClock(api, "1", 1)).msPerBlock, null);
});

test("grant selection refuses limits from another runtime and uses exact cap boundaries", () => {
  const config = { specVersion: 42, limits: {
    small_tipper: "1000", big_tipper: "5000", small_spender: "500000",
    medium_spender: "10000000", big_spender: "50000000", treasurer: "100000000",
  } };
  assert.equal(spendLimits(43, config), null);
  const limits = spendLimits(42, config)!;
  const tracks = Object.keys(limits).map((name) => ({ name } as TrackInfo));
  const edge = new BN(limits.medium_spender);
  assert.equal(selectSpendTrack(tracks, limits, edge)?.name, "medium_spender");
  assert.equal(selectSpendTrack(tracks, limits, edge.addn(1))?.name, "big_spender");
  assert.equal(selectSpendTrack(tracks, limits, new BN(limits.treasurer).addn(1)), undefined);
});

test("the finalized release version selects its own grant caps", () => {
  const tracks = [{ name: "small_spender" }, { name: "medium_spender" }] as TrackInfo[];
  const amount = new BN("500000000000000000"); // 500,000 VARA
  const limits = spendLimits(20200)!;
  assert.deepEqual(limits, {
    small_tipper: "1000000000000000", big_tipper: "5000000000000000", small_spender: "500000000000000000",
    medium_spender: "10000000000000000000", big_spender: "50000000000000000000", treasurer: "100000000000000000000",
  });
  assert.equal(selectSpendTrack(tracks, spendLimits(20101)!, amount)?.name, "medium_spender");
  assert.equal(selectSpendTrack(tracks, limits, amount)?.name, "small_spender");
  assert.equal(selectSpendTrack(tracks, limits, amount.addn(1))?.name, "medium_spender");
  assert.equal(spendLimits(20201), null);
});

test("nested SCALE call JSON preserves a large treasury amount and a delayed payout", () => {
  const registry = { findMetaCall: (index: Uint8Array) => index[0] === 1
    ? { section: "utility", method: "batchAll", meta: { args: [], docs: [] } }
    : { section: "treasury", method: "spend", meta: { args: [{ name: "validFrom", type: "Option<u32>" }], docs: [] } }
  };
  const root = decodeCallTree(registry, { callIndex: "0x0100", args: { calls: [{
    callIndex: "0x0200", args: { amount: "0x00000000000000008ac7230489e80000", beneficiary: TREASURY_ADDRESS, valid_from: 42 },
  }] } });
  const result = proposalSummary(root);
  assert.equal(result.complex, true);
  assert.equal(result.blockedTreasuryCall, true);
  assert.deepEqual(result.spends, [{ amount: "10000000000000000000", beneficiary: TREASURY_ADDRESS, legacy: false, validFrom: 42 }]);
});

test("payout permits first payable block and retry but excludes expiry and an existing payment", () => {
  const spend = { index: 2, amount: "123", beneficiary: TREASURY_ADDRESS, validFrom: 10, expireAt: 15, status: "pending" as const };
  assert.equal(canClaim(spend, 9), false);
  assert.equal(canClaim(spend, 10), true);
  assert.equal(canClaim({ ...spend, status: "failed" }, 14), true);
  assert.equal(canClaim({ ...spend, status: "attempted" }, 14), false);
  assert.equal(canClaim(spend, 15), false);
});

test("a failed attempt supersedes its earlier Paid event until a successful retry", () => {
  const spend = { index: 2, amount: "123", beneficiary: TREASURY_ADDRESS, validFrom: 10, expireAt: 15, status: "failed" as const };
  const budget = treasuryBudget({ free: BigInt(123), frozen: BigInt(0), reserved: BigInt(0), existentialDeposit: BigInt(0) }, undefined, undefined, [spend], 12);
  const params = { spend, block: 12, validFrom: 10, expires: 15, budget };
  const attempt = { kind: "Paid", spendIndex: 2 };
  const failure = { kind: "PaymentFailed", spendIndex: 2 };
  assert.equal(payoutState({ ...params, paid: latestSpendPayment([failure, attempt], 2)?.kind === "Paid" }), "Payout failed · retry available");
  assert.equal(payoutState({ ...params, paid: latestSpendPayment([attempt, failure, attempt], 2)?.kind === "Paid" }), "Paid");
  assert.equal(payoutState({ ...params, block: 15 }), "Expired · not paid");
});

test("required support rounds up to the first integer balance meeting the chain threshold", () => {
  const track = { minSupport: { kind: "linearDecreasing", length: 1_000_000_000, floor: 100_000_000, ceil: 300_000_000 } } as TrackInfo;
  assert.equal(requiredSupport(track, new BN(11)), "2");
  assert.equal(requiredSupport(track, new BN(11), 0), "4");
});

const registry = new TypeRegistry();
const balance = (amount: string | null) => registry.createType("Option<u128>", amount);
const pot = { free: BigInt("9007199254741093"), frozen: BigInt(40), reserved: BigInt(25), existentialDeposit: BigInt(100) };
const spend = { index: 1, amount: "20", beneficiary: TREASURY_ADDRESS, validFrom: 12, expireAt: 20, status: "pending" as const };
const rows = [spend, { ...spend, index: 2, expireAt: 10 }, { ...spend, index: 3, status: "attempted" as const }];

test("legacy treasury estimates commitments from open spends, excluding expired and paid rows", () => {
  const legacy = treasuryBudget(pot, undefined, undefined, rows, 10);
  assert.deepEqual(legacy, { policy: "unsupported", liquid: "9007199254740993", commitments: "20", protectedReserve: null, headroom: "9007199254740973" });
  assert.equal(payoutShortfall(legacy, legacy.liquid), BigInt(0));
  assert.equal(payoutShortfall(legacy, "9007199254740994"), BigInt(1));
});

test("inactive settlement distinguishes an uninitialized counter from an initialized zero", () => {
  const uninitialized = treasuryBudget(pot, balance(null), balance(null), rows, 10);
  assert.deepEqual(uninitialized, { policy: "inactive", liquid: "9007199254740993", commitments: null, protectedReserve: null, headroom: null });
  const initialized = treasuryBudget(pot, balance(null), balance("0"), rows, 10);
  assert.deepEqual(initialized, { ...uninitialized, commitments: "0", headroom: "9007199254740993" });
  const reconciled = treasuryBudget(pot, balance(null), balance("60"), rows, 10);
  assert.equal(reconciled.commitments, "60");
  assert.equal(reconciled.headroom, "9007199254740933");
});

test("active settlement uses the canonical counter, including commitments absent from the open rows", () => {
  const active = treasuryBudget(pot, balance("0"), balance("9007199254740993"), rows, 10);
  assert.deepEqual(active, { policy: "active", liquid: "9007199254740993", commitments: "9007199254740993", protectedReserve: "0", headroom: "0" });
  assert.equal(payoutShortfall(active, spend.amount), BigInt(0));
  const short = treasuryBudget(pot, balance("1"), balance("9007199254740993"), rows, 10);
  assert.equal(short.headroom, "-1");
  assert.equal(payoutShortfall(short, spend.amount), BigInt(1));
  const unknown = treasuryBudget(pot, balance("0"), balance(null), rows, 10);
  assert.equal(unknown.headroom, null);
  assert.equal(payoutShortfall(unknown, spend.amount), null);
  const params = { spend, block: 12, validFrom: 12, expires: 20 };
  assert.equal(payoutState({ ...params, budget: unknown }), "Settlement coverage unavailable");
  assert.equal(payoutState({ ...params, budget: short }), "Settlement shortfall");
  assert.equal(payoutState({ ...params, budget: short, unlocking: [{ amount: "1", ready: true }] }), "Funds unlocked · ready to return to treasury");
  assert.equal(payoutState({ ...params, budget: active }), "Ready for payout");
  assert.equal(payoutState({ ...params, budget: short, spend: { ...spend, status: "attempted" } }), "Paid");
});

test("a pool withdrawal only changes payout status if it can cover the full settlement deficit", () => {
  const budget = treasuryBudget(pot, balance("30"), balance("9007199254740993"), rows, 12);
  const params = { spend, budget, block: 12, validFrom: 12, expires: 20 };
  const ready = { amount: "10", ready: true };
  assert.equal(payoutState({ ...params, unlocking: [ready, { amount: "19", ready: false }] }), "Settlement shortfall");
  assert.equal(payoutState({ ...params, unlocking: [ready, { amount: "20", ready: false }] }), "Waiting for funds from the pool");
  assert.equal(payoutState({ ...params, unlocking: [ready, { amount: "20", ready: true }] }), "Funds unlocked · ready to return to treasury");
});

test("settlement liquidity uses the larger of the frozen free amount and existential deposit", () => {
  const locked = treasuryBudget({ ...pot, free: BigInt(200), frozen: BigInt(160) }, balance("30"), balance("10"), [], 10);
  assert.equal(locked.liquid, "65");
  assert.equal(locked.headroom, "25");
  assert.equal(treasuryBudget({ ...pot, free: BigInt(90) }, balance("0"), balance("0"), [], 10).liquid, "0");
});
