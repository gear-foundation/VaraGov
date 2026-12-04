import { BN } from "@polkadot/util";
import { blake2AsHex, encodeAddress } from "@polkadot/util-crypto";
import { DECIMALS, SS58_PREFIX } from "../chain/format";
import { ONGOING_PHASES, type DecodedCall, type Referendum } from "../chain/referenda";
import type { DirectVote } from "../chain/direct-votes";
import type { TrackInfo } from "../chain/tracks";
import { GEAR_BANK_ADDRESS, requiredSupport, selectSpendTrack, TREASURY_ADDRESS } from "../chain/treasury";
import type { TreasurySpend } from "../chain/treasury-spend";
import type { RefContent } from "../content";
import type { TreasurySnapshot } from "../server/treasury";
import type { TreasuryEventDto } from "../server/treasury-events";
import { DEMO_REF } from "./config";
import {
  APPROVAL_OFFSET, CONFIRMATION_OFFSET, DECISION_PERIOD, DEPOSIT_TIMEOUT, ENACTMENT_OFFSET,
  PAYOUT_PERIOD, stageAt, UNBOND_OFFSET, VOTING_OFFSET,
} from "./stages";
const SPEND = 9001;
const BASE_BLOCK = 40_000_000;
const BLOCK_MS = 3_000;
const account = (byte: number) => encodeAddress(new Uint8Array(32).fill(byte), SS58_PREFIX);
const beneficiary = account(23);
const vara = (amount: number) => (BigInt(amount) * BigInt(10) ** BigInt(DECIMALS)).toString();
const grantAmount = 20_000;
const stakedTranche = 50_000_000;
const liquidBeforeWithdrawal = 12_500;
export const DEMO_OPERATING_TARGET = 100_000;
const poolWithdrawal = grantAmount + DEMO_OPERATING_TARGET - liquidBeforeWithdrawal;

export type SimulationRun = { revision: number; run: number; step: number; startedAt: string };
export const INITIAL_RUN: SimulationRun = { revision: 0, run: 0, step: 0, startedAt: "2026-11-30T09:00:00.000Z" };

const smallSpender: TrackInfo = {
  id: 32, name: "small_spender", displayName: "Small Spender", maxDeciding: 10,
  decisionDeposit: new BN(vara(500)), preparePeriod: 240, decisionPeriod: DECISION_PERIOD,
  confirmPeriod: 1_200, minEnactmentPeriod: 1_200,
  minApproval: { kind: "linearDecreasing", length: 1e9, ceil: 800_000_000, floor: 500_000_000 },
  minSupport: { kind: "linearDecreasing", length: 1e9, ceil: 20_000_000, floor: 1_000_000 },
};

const demoIssuance = vara(100_000_000);
const demoLimits = {
  small_tipper: vara(1_000),
  big_tipper: vara(5_000),
  small_spender: vara(50_000),
  medium_spender: vara(500_000),
  big_spender: vara(5_000_000),
  treasurer: vara(50_000_000),
};
const largeGrantLimits = {
  ...demoLimits, small_spender: vara(500_000), medium_spender: vara(10_000_000),
  big_spender: vara(50_000_000), treasurer: vara(100_000_000),
};
const mediumSpender: TrackInfo = {
  ...smallSpender, id: 33, name: "medium_spender", displayName: "Medium Spender",
  decisionPeriod: 14 * 28_800, confirmPeriod: 28_800, minEnactmentPeriod: 28_800,
};
const demoSupport = {
  small_tipper: vara(10_000),
  big_tipper: vara(25_000),
  small_spender: requiredSupport(smallSpender, new BN(demoIssuance)),
  medium_spender: vara(250_000),
  big_spender: vara(500_000),
  treasurer: vara(1_000_000),
  root: vara(2_000_000),
};

const content: NonNullable<RefContent> = {
  index: DEMO_REF, trackId: smallSpender.id, proposer: beneficiary, metadataHash: null,
  title: "Community tooling grant",
  contentMd: "Pilot grant to maintain public tooling for Vara builders and publish a short delivery report.\n\n**Requested amount:** 20,000 VARA",
};
const call: NonNullable<DecodedCall> = {
  hex: "0x",
  root: {
    kind: "call", callIndex: "0x", section: "treasury", method: "spend", docs: null, sails: null,
    args: [
      { name: "amount", type: "Balance", value: vara(grantAmount) },
      { name: "beneficiary", type: "AccountId", value: beneficiary },
      { name: "validFrom", type: "Option<BlockNumber>", value: null },
    ],
  },
};

export function simulationFrame({ startedAt, step }: Pick<SimulationRun, "startedAt" | "step">) {
  const stage = stageAt(step);
  const largeGrant = stage.id === "grant1000";
  const amount = vara(largeGrant ? 2_500_000 : grantAmount);
  const payoutPeriod = largeGrant ? 30 * 28_800 : PAYOUT_PERIOD;
  const activeIssuance = largeGrant ? vara(10_170_000_000) : demoIssuance;
  const track = largeGrant
    ? selectSpendTrack([smallSpender, mediumSpender], largeGrantLimits, new BN(amount)) ?? mediumSpender
    : smallSpender;
  const at = (offset: number) => BASE_BLOCK + offset;
  const withdrawOffset = 5_010;
  const stamp = (block: number) => Date.parse(startedAt) + (block - at(stageAt(0).offset)) * BLOCK_MS;
  const block = at(stage.offset);
  const event = (offset: number, ordinal: number, kind: string, data: string[], linked = true, spend = false): TreasuryEventDto => ({
    block: at(offset), ordinal, timestamp: new Date(stamp(at(offset))).toISOString(), kind, data,
    refIndex: linked ? DEMO_REF : null, spendIndex: spend ? SPEND : null, txHash: null,
  });
  const isPaid = stage.id === "paid" || stage.id === "paidRetry";
  const isVoided = stage.id === "voided";
  const isEmpty = stage.id === "unconfigured";
  const hasSpend = stage.phase === "approved" && !["approved", "executionFailed", "nestedFailure"].includes(stage.id);
  const hasPoolFunds = stage.id === "unbondStarted" ||
    (stage.phase === "approved" && !["delayed", "underfunded", "nestedFailure"].includes(stage.id));
  const funded = hasPoolFunds && stage.offset >= withdrawOffset && stage.id !== "expired";
  const era = 11 + Math.floor((stage.offset - ENACTMENT_OFFSET) / 2_000);
  const liquidAfterWithdrawal = liquidBeforeWithdrawal + poolWithdrawal;
  const free = vara(isEmpty ? 0 : largeGrant ? DEMO_OPERATING_TARGET : isPaid ? liquidAfterWithdrawal - grantAmount
    : funded || stage.id === "delayed" ? liquidAfterWithdrawal : liquidBeforeWithdrawal);
  const validFrom = at(stage.id === "delayed" ? 5_000 : ENACTMENT_OFFSET);
  const expireAt = validFrom + payoutPeriod;
  const spend: TreasurySpend | null = hasSpend && !isVoided && stage.id !== "missingSpend" ? {
    index: SPEND, amount, beneficiary, validFrom, expireAt,
    status: stage.id === "failed" ? "failed" : stage.id === "unknown" ? "unknown" : isPaid ? "attempted" : "pending",
  } : null;
  const spends = spend ? [spend] : [];
  if (stage.id === "mixed") {
    spends.push(
      { index: SPEND + 1, amount: vara(600), beneficiary: account(28), validFrom: block + 400, expireAt: block + 4_000, status: "pending" },
      { index: SPEND + 2, amount: vara(1_200), beneficiary: account(29), validFrom: block - 800, expireAt: block, status: "pending" },
    );
  }
  const obligations = spends.filter((row) => row.expireAt > block && row.status !== "attempted")
    .reduce((sum, row) => sum + BigInt(row.amount), BigInt(0)).toString();
  const poolUnavailable = stage.id === "poolUnavailable";
  const treasury: TreasurySnapshot = {
    address: TREASURY_ADDRESS,
    clock: { block, timestamp: stamp(block), msPerBlock: BLOCK_MS },
    specVersion: 20101,
    limits: isEmpty ? null : largeGrant ? largeGrantLimits : demoLimits,
    spends, free, obligations,
    remaining: (BigInt(free) - BigInt(obligations)).toString(),
    support: isEmpty ? {} : largeGrant ? {
      ...demoSupport, medium_spender: requiredSupport(track, new BN(activeIssuance)),
      big_spender: vara(50_850_000), treasurer: vara(101_700_000), root: vara(508_500_000),
    } : demoSupport, payoutPeriod,
    trackTiming: { [track.name]: { decisionPeriod: track.decisionPeriod, maxDeciding: track.maxDeciding } },
    infrastructure: isEmpty ? null : { usd: 18_000, due: "2027-09-30" },
    multisig: isEmpty ? null : { address: account(40), threshold: 3, signers: [account(41), account(42), account(43), account(44)] },
    poolUnavailable,
    pool: isEmpty || poolUnavailable ? null : {
      id: 7, balance: vara(stakedTranche - (largeGrant ? DEMO_OPERATING_TARGET : hasPoolFunds ? poolWithdrawal : 0)),
      unlocking: hasPoolFunds && !funded ? [{ era: 12, amount: vara(poolWithdrawal), ready: era >= 12 }] : [],
      era, activeIndex: era,
      activeStart: stamp(at(ENACTMENT_OFFSET + (era - 11) * 2_000)), blocksPerEra: 2_000,
      atBlock: block, state: "Blocked", roles: null, members: 1, claimPermission: "Permissioned",
      validators: [
        { address: account(33), active: true, commission: 3 },
        { address: account(34), active: false, commission: 8 },
      ],
      proxies: [
        { delegate: account(40), proxyType: "TreasuryPoolOperator", delay: "0" },
        { delegate: account(45), proxyType: "TreasuryPoolWithdraw", delay: "0" },
      ], pendingRewards: vara(350),
    },
  };
  const accepted = stage.phase === "approved";
  const hasDeposit = !["submitted", "timedOut", "unconfigured"].includes(stage.id);
  const hasDecision = hasDeposit && !["preparing", "queueing"].includes(stage.id);
  const passed = stage.phase === "confirming" || accepted;
  const lowVote: DirectVote = { voter: account(24), kind: "standard", aye: vara(120_000), nay: null, abstain: null, conviction: 1 };
  const nayAmount = stage.id === "rejected" ? 146_667 : 120_000;
  const nayVote: DirectVote = { voter: account(26), kind: "standard", aye: null, nay: vara(nayAmount), abstain: null, conviction: 1 };
  const supportingVotes: DirectVote[] = [
    { ...lowVote, aye: vara(2_000_000), conviction: 2 },
    { ...lowVote, voter: account(25), aye: vara(2_000_000), conviction: 2 },
  ];
  const votes = passed ? [...supportingVotes, nayVote] : hasDecision ? [lowVote, nayVote] : [];
  const tally = {
    ayes: vara(passed ? 8_000_000 : hasDecision ? 120_000 : 0),
    nays: vara(hasDecision ? nayAmount : 0),
    support: vara(passed ? 4_000_000 : hasDecision ? 120_000 : 0),
  };
  const ongoing = ONGOING_PHASES.includes(stage.phase);
  const referendum: Referendum = {
    index: DEMO_REF, trackId: track.id, phase: stage.phase, proposer: beneficiary, proposalHash: null, proposalLen: null, inlineHex: null,
    submittedAt: at(stageAt(0).offset), decidingSince: hasDecision ? at(VOTING_OFFSET) : null,
    confirmingUntil: stage.phase === "confirming" ? at(APPROVAL_OFFSET) : null,
    decidedAt: ongoing ? null : accepted ? at(APPROVAL_OFFSET) : block,
    decisionDepositWho: hasDeposit ? beneficiary : null, enactment: { type: "after", block: track.minEnactmentPeriod },
    undecidingTimeout: DEPOSIT_TIMEOUT,
    tally: ongoing ? { ayes: new BN(tally.ayes), nays: new BN(tally.nays), support: new BN(tally.support) } : null,
    snapshot: { atBlock: block, activeIssuance: new BN(activeIssuance), track },
  };
  const demoContent = largeGrant ? {
    ...content, trackId: track.id, title: "$1,000 community tooling grant",
    contentMd: "Pilot grant to maintain public tooling for Vara builders.\n\n**Requested amount:** 2,500,000 VARA",
  } : stage.id === "mismatchedApplication" ? {
    ...content, contentMd: "Pilot grant for public tooling.\n\n**Requested amount:** 2,000 VARA",
  } : stage.id === "textVerified" ? {
    ...content, title: "Publish a community roadmap",
    contentMd: "The community should publish a quarterly roadmap and report on its delivery.",
  } : content;
  const demoCall: DecodedCall = stage.id === "textVerified" ? {
    hex: "0x",
    root: { kind: "call", callIndex: "0x", section: "system", method: "remark", docs: null, sails: null,
      args: [{ name: "remark", type: "Bytes", value: `VaraGov:${blake2AsHex(`${demoContent.title}\n${demoContent.contentMd}`, 256)}` }] },
  } : stage.id === "nestedFailure" ? {
    hex: "0x",
    root: { kind: "call", callIndex: "0x", section: "utility", method: "batch", docs: null, sails: null,
      args: [{ name: "calls", type: "Vec<Call>", value: [call.root] }] },
  } : stage.id === "delayed" || largeGrant ? {
    ...call, root: { ...call.root, args: call.root.args.map((arg) => arg.name === "validFrom" && stage.id === "delayed"
      ? { ...arg, value: validFrom } : arg.name === "amount" ? { ...arg, value: amount } : arg) },
  } : call;
  const events = [
    ...(isPaid ? [event(stage.offset, 0, "Paid", [String(SPEND)], true, true)] : []),
    ...(isVoided ? [event(stage.offset, 0, "AssetSpendVoided", [String(SPEND)], true, true)] : []),
    ...(stage.id === "failed" || stage.id === "paidRetry" ? [event(5_100, 0, "PaymentFailed", [String(SPEND), "The demo payment processor temporarily rejected the transfer."], true, true)] : []),
    ...(funded ? [event(withdrawOffset, 0, "Withdrawn", [TREASURY_ADDRESS, "7", vara(poolWithdrawal)])] : []),
    ...(hasPoolFunds ? [event(UNBOND_OFFSET, 0, "Unbonded", [TREASURY_ADDRESS, "7", vara(poolWithdrawal), vara(poolWithdrawal), "12", account(40)])] : []),
    ...(hasSpend ? [
      event(ENACTMENT_OFFSET, 1, "AssetSpendApproved", [String(SPEND), "Native", amount, beneficiary, String(validFrom), String(expireAt)], true, true),
      event(ENACTMENT_OFFSET, 0, "Executed", []),
    ] : []),
    ...(stage.id === "executionFailed" ? [event(stage.offset, 0, "ExecutionFailed", ["Treasury.InsufficientPermission"])] : []),
    ...(stage.id === "nestedFailure" ? [event(stage.offset, 0, "NestedFailure", ["utility.BatchInterrupted", "Treasury.InsufficientPermission"])] : []),
    ...(stage.id === "confirmationLost" ? [
      event(stage.offset, 2, "ConfirmAborted", [String(DEMO_REF)]),
      event(stage.offset, 1, "VoteCast", [lowVote.voter, "Replaced vote with Aye", lowVote.aye!, "1"]),
      event(stage.offset, 0, "VoteCast", [supportingVotes[1].voter, "Removed vote", supportingVotes[1].aye!]),
    ] : []),
    ...(passed || stage.id === "confirmationLost" ? [event(CONFIRMATION_OFFSET, 2, "ConfirmStarted", [String(DEMO_REF)])] : []),
    ...(passed || stage.id === "confirmationLost" ? supportingVotes.map((vote, ordinal) =>
      event(CONFIRMATION_OFFSET, ordinal, "VoteCast", [vote.voter, "Aye", vote.aye!, "2"])) : []),
    ...(hasDecision ? [
      event(VOTING_OFFSET, 1, "VoteCast", [nayVote.voter, "Nay", nayVote.nay!, "1"]),
      event(VOTING_OFFSET, 0, "VoteCast", [lowVote.voter, "Aye", lowVote.aye!, "1"]),
    ] : []),
    ...(!isEmpty ? [
      event(stageAt(0).offset, 3, "PaidOut", [TREASURY_ADDRESS, "7", vara(150)], false),
      event(stageAt(0).offset, 2, "Nominated", [account(33), account(34)], false),
    ] : []),
    ...(stage.id === "mixed" ? [
      event(stage.offset, 2, "ValidatorsOffline", [account(33)], false),
      event(stage.offset, 1, "ValidatorSlashed", [account(34), vara(75)], false),
      ...spends.slice(1).map((row, ordinal) => ({
        ...event(ENACTMENT_OFFSET - 1, ordinal, "AssetSpendApproved", [
          String(row.index), "Native", row.amount, row.beneficiary, String(row.validFrom), String(row.expireAt),
        ], false),
        spendIndex: row.index,
      })),
    ] : []),
  ].sort((a, b) => b.block - a.block || b.ordinal - a.ordinal);
  const deposits = Array.from({ length: isEmpty || stage.id === "feesOnly" ? 0 : stage.id === "mixed" ? 9 : 1 },
    (_, index) => event(stageAt(0).offset + index * 5, 0, "Transfer", [account(27 + index), TREASURY_ADDRESS, vara(500 + index * 40)], false))
    .reverse();
  const fees = Array.from({ length: isEmpty ? 0 : stage.id === "mixed" ? 14 : 1 },
    (_, index) => event(stageAt(0).offset + index * 5, 1, "Transfer", [GEAR_BANK_ADDRESS, TREASURY_ADDRESS, String(25_000_000_000 + index * 100_000_000)], false))
    .reverse();
  const history = {
    events, deposits, trackingSince: isEmpty ? null : BASE_BLOCK, indexedThrough: isEmpty ? null : block,
    rewards: isEmpty ? null : { total: vara(150), month: vara(stage.offset > 30 * 86400_000 / BLOCK_MS ? 0 : 150), latest: new Date(stamp(at(stageAt(0).offset))).toISOString() },
  };
  return { treasury, referendum, track, call: demoCall, content: demoContent, tally, votes, activeIssuance, history, fees, stage, quoteUsd: isEmpty ? null : 0.0004 };
}

export function simulationEvent(run: SimulationRun) {
  const { treasury, referendum, content, history, tally, activeIssuance, call, track, stage, quoteUsd } = simulationFrame(run);
  const { index, phase, trackId, proposer, submittedAt, decidingSince, confirmingUntil, decidedAt } = referendum;
  const kind = stage.event;
  return {
    revision: run.revision, run: run.run, step: run.step, label: stage.label,
    clock: treasury.clock, treasury, quoteUsd, referendum: { index, phase, trackId, proposer, submittedAt, decidingSince, confirmingUntil, decidedAt, tally, activeIssuance, title: content.title, enactment: referendum.enactment, decisionDepositWho: referendum.decisionDepositWho, call,
      track: { ...track, decisionDeposit: track.decisionDeposit.toString() },
    },
    events: [
      ...history.events.filter((event) => event.block === treasury.clock.block && event.kind !== kind && !["VoteCast", "PaidOut", "Nominated", "ValidatorsOffline", "ValidatorSlashed"].includes(event.kind))
        .reverse().map(({ kind, data, refIndex, spendIndex }) => ({ kind, data, refIndex, spendIndex })),
      ...(kind ? [{ kind, data: [String(DEMO_REF)], refIndex: DEMO_REF, spendIndex: null }] : []),
    ],
  };
}
