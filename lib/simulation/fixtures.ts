import { BN } from "@polkadot/util";
import { encodeAddress } from "@polkadot/util-crypto";
import { DECIMALS, SS58_PREFIX } from "../chain/format";
import type { DecodedCall, Phase, Referendum } from "../chain/referenda";
import type { TrackInfo } from "../chain/tracks";
import { GEAR_BANK_ADDRESS, TREASURY_ADDRESS } from "../chain/treasury";
import type { TreasurySpend } from "../chain/treasury-spend";
import type { RefContent } from "../content";
import type { TreasurySnapshot } from "../server/treasury";
import type { TreasuryEventDto } from "../server/treasury-events";
import { DEMO_REF } from "./config";
const SPEND = 9001;
const BASE_BLOCK = 40_000_000;
const BLOCK_MS = 3_000;
const PAYOUT_PERIOD = 57_600;
const account = (byte: number) => encodeAddress(new Uint8Array(32).fill(byte), SS58_PREFIX);
const beneficiary = account(23);
const vara = (amount: number) => (BigInt(amount) * BigInt(10) ** BigInt(DECIMALS)).toString();
const amount = vara(20_000);

export const STEPS = [
  {
    label: "Awaiting decision deposit", offset: 100, phase: "preparing",
    descriptionRu: "Заявка подана. Для перехода к голосованию нужно внести залог.",
  },
  {
    label: "Voting", offset: 350, phase: "deciding",
    descriptionRu: "Идёт голосование. Для одобрения нужно достичь порогов одобрения и поддержки.",
  },
  {
    label: "Confirming", offset: 600, phase: "confirming",
    descriptionRu: "Оба порога достигнуты. Они должны удерживаться до конца периода подтверждения.",
  },
  {
    label: "Approved · awaiting enactment", offset: 1_800, phase: "approved",
    descriptionRu: "Референдум одобрен. Сеть должна исполнить решение и зарегистрировать расход казны.",
  },
  {
    label: "Awaiting pool withdrawal", offset: 3_000, phase: "approved",
    descriptionRu: "Расход зарегистрирован, но свободных средств казны пока не хватает. Часть средств выводится из стейкинг-пула.",
  },
  {
    label: "Ready for payout", offset: 5_000, phase: "approved",
    descriptionRu: "Свободных средств достаточно и окно выплаты открыто. Получатель может запросить выплату.",
  },
  {
    label: "Payout failed", offset: 5_100, phase: "approved",
    descriptionRu: "Попытка выплаты завершилась ошибкой. Её можно повторить до закрытия окна выплаты.",
  },
  {
    label: "Paid after retry", offset: 5_200, phase: "approved",
    descriptionRu: "Повторная попытка успешна. Средства перечислены получателю.",
  },
] as const satisfies readonly { label: string; offset: number; phase: Phase; descriptionRu: string }[];

export type SimulationRun = { revision: number; run: number; step: number; startedAt: string };
export const INITIAL_RUN: SimulationRun = { revision: 0, run: 0, step: 0, startedAt: "2026-11-30T09:00:00.000Z" };

const track: TrackInfo = {
  id: 32, name: "small_spender", displayName: "Small Spender", maxDeciding: 10,
  decisionDeposit: new BN(vara(500)), preparePeriod: 300, decisionPeriod: 28_800,
  confirmPeriod: 1_200, minEnactmentPeriod: 1_200,
  minApproval: { kind: "linearDecreasing", length: 1e9, ceil: 800_000_000, floor: 500_000_000 },
  minSupport: { kind: "linearDecreasing", length: 1e9, ceil: 20_000_000, floor: 1_000_000 },
};

const content: NonNullable<RefContent> = {
  index: DEMO_REF, trackId: track.id, proposer: beneficiary, metadataHash: null,
  title: "Community tooling grant",
  contentMd: "Pilot grant to maintain public tooling for Vara builders and publish a short delivery report.\n\n**Requested amount:** 20,000 VARA",
};
const call: DecodedCall = {
  hex: "0x",
  root: {
    kind: "call", callIndex: "0x", section: "treasury", method: "spend", docs: null, sails: null,
    args: [
      { name: "amount", type: "Balance", value: amount },
      { name: "beneficiary", type: "AccountId", value: beneficiary },
      { name: "validFrom", type: "Option<BlockNumber>", value: null },
    ],
  },
};

export function simulationFrame({ startedAt, step }: Pick<SimulationRun, "startedAt" | "step">) {
  const blockAt = (at: number) => BASE_BLOCK + STEPS[at].offset;
  const stamp = (block: number) => Date.parse(startedAt) + (block - BASE_BLOCK) * BLOCK_MS;
  const block = blockAt(step);
  const event = (at: number, ordinal: number, kind: string, data: string[], linked = true, spend = false): TreasuryEventDto => ({
    block: blockAt(at), ordinal, timestamp: new Date(stamp(blockAt(at))).toISOString(), kind, data,
    refIndex: linked ? DEMO_REF : null, spendIndex: spend ? SPEND : null, txHash: null,
  });
  const free = vara(step < 5 ? 12_500 : step < 7 ? 35_000 : 15_000);
  const obligations = step >= 4 && step < 7 ? amount : "0";
  const validFrom = blockAt(4);
  const expireAt = validFrom + PAYOUT_PERIOD;
  const spend: TreasurySpend | null = step < 4 ? null : {
    index: SPEND, amount, beneficiary, validFrom, expireAt,
    status: step === 6 ? "failed" : step === 7 ? "attempted" : "pending",
  };
  const treasury: TreasurySnapshot = {
    address: TREASURY_ADDRESS,
    clock: { block, timestamp: stamp(block), msPerBlock: BLOCK_MS },
    specVersion: 20101,
    limits: { small_spender: vara(50_000), medium_spender: vara(500_000) },
    spends: spend ? [spend] : [], free, obligations,
    remaining: (BigInt(free) - BigInt(obligations)).toString(),
    support: { small_spender: vara(100_000) }, payoutPeriod: PAYOUT_PERIOD,
    infrastructure: { usd: 1_500, due: "2027-01-31" },
    multisig: { address: account(40), threshold: 2, signers: [account(41), account(42), account(43)] },
    poolUnavailable: false,
    pool: {
      id: 7, balance: vara(500_000), unlocking: step === 4 ? [{ era: 12, amount: vara(22_500), ready: false }] : [],
      era: step < 5 ? 11 : 12, activeIndex: step < 5 ? 11 : 12,
      activeStart: stamp(blockAt(step < 5 ? 4 : 5)), blocksPerEra: 2_000,
      atBlock: block, state: "Open", roles: null, members: 1, claimPermission: "Permissioned",
      validators: [{ address: account(33), active: true, commission: 3 }],
      proxies: [], pendingRewards: vara(350),
    },
  };
  const stage = STEPS[step];
  const tally = { ayes: vara(step < 2 ? 150_000 : 9_000_000), nays: vara(120_000), support: vara(step < 2 ? 120_000 : 4_000_000) };
  const activeIssuance = vara(100_000_000);
  const referendum: Referendum = {
    index: DEMO_REF, trackId: track.id, phase: stage.phase, proposer: beneficiary, proposalHash: null, proposalLen: null, inlineHex: null,
    submittedAt: BASE_BLOCK, decidingSince: step >= 1 ? blockAt(1) : null,
    confirmingUntil: step === 2 ? blockAt(3) : null, decidedAt: step >= 3 ? blockAt(3) : null,
    decisionDepositWho: step >= 1 ? beneficiary : null, enactment: { type: "after", block: 1_200 },
    undecidingTimeout: 403_200,
    tally: step >= 3 ? null : { ayes: new BN(tally.ayes), nays: new BN(tally.nays), support: new BN(tally.support) },
    snapshot: { atBlock: block, activeIssuance: new BN(activeIssuance), track },
  };
  const events = [
    ...(step >= 7 ? [event(7, 0, "Paid", [String(SPEND)], true, true)] : []),
    ...(step >= 6 ? [event(6, 0, "PaymentFailed", [String(SPEND)], true, true)] : []),
    ...(step >= 5 ? [event(5, 0, "Withdrawn", [beneficiary, "7", vara(22_500)])] : []),
    ...(step >= 4 ? [
      event(4, 2, "Unbonded", [beneficiary, "7", vara(22_500), "22500", "12"]),
      event(4, 1, "AssetSpendApproved", [String(SPEND), "Native", amount, beneficiary, String(validFrom), String(expireAt)], true, true),
      event(4, 0, "Executed", []),
    ] : []),
    ...(step >= 1 ? [event(1, 0, "VoteCast", [account(24), "Aye", vara(120_000)])] : []),
  ];
  const deposits = [event(0, 0, "Transfer", [account(27), TREASURY_ADDRESS, vara(500)], false)];
  const fees = [event(0, 1, "Transfer", [GEAR_BANK_ADDRESS, TREASURY_ADDRESS, "25000000000"], false)];
  const history = { events, deposits, trackingSince: BASE_BLOCK, indexedThrough: block, rewards: null };
  return { treasury, referendum, track, call, content, tally, activeIssuance, history, fees, stage };
}

const REFERENDUM_EVENTS = ["Submitted", "DecisionStarted", "ConfirmStarted", "Confirmed"];

export function simulationEvent(run: SimulationRun) {
  const { treasury, referendum, content, history, tally, activeIssuance, call, track } = simulationFrame(run);
  const { index, phase, trackId, proposer, submittedAt, decidingSince, confirmingUntil, decidedAt } = referendum;
  const kind = REFERENDUM_EVENTS[run.step];
  return {
    revision: run.revision, run: run.run, step: run.step, label: STEPS[run.step].label,
    clock: treasury.clock, treasury, referendum: { index, phase, trackId, proposer, submittedAt, decidingSince, confirmingUntil, decidedAt, tally, activeIssuance, title: content.title, enactment: referendum.enactment, decisionDepositWho: referendum.decisionDepositWho, call,
      track: { ...track, decisionDeposit: track.decisionDeposit.toString() },
    },
    events: [
      ...history.events.filter((event) => event.block === treasury.clock.block && event.kind !== "VoteCast")
        .reverse().map(({ kind, data, refIndex, spendIndex }) => ({ kind, data, refIndex, spendIndex })),
      ...(kind ? [{ kind, data: [String(DEMO_REF)], refIndex: DEMO_REF, spendIndex: null }] : []),
    ],
  };
}
