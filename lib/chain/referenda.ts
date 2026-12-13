import type { ApiPromise } from "@polkadot/api";
import { BN } from "@polkadot/util";
import type { TrackInfo } from "./tracks";
import {
  decodeCallTree,
  isDecodedCallNode,
  type DecodedCallValue,
  type CallRegistry,
  type DecodedCallNode,
} from "./call-decoder";
import { resolveProgramIdlEntry } from "./idl-registry";
import { enrichSailsMessages } from "./sails-decoder";

export type Phase =
  | "preparing"
  | "queueing"
  | "deciding"
  | "confirming"
  | "approved"
  | "rejected"
  | "cancelled"
  | "timedOut"
  | "killed";

export const ONGOING_PHASES: Phase[] = [
  "preparing",
  "queueing",
  "deciding",
  "confirming",
];

export type Tally = { ayes: BN; nays: BN; support: BN };

export type Referendum = {
  snapshot?: { atBlock: number; activeIssuance: BN; track: TrackInfo | undefined };
  index: number;
  phase: Phase;
  trackId: number | null; // null for terminal variants (track is dropped from state)
  proposer: string | null;
  proposalHash: string | null;
  proposalLen: number | null;
  inlineHex: string | null;
  submittedAt: number | null;
  decidingSince: number | null;
  confirmingUntil: number | null;
  decidedAt: number | null; // block of terminal event
  tally: Tally | null; // only while ongoing
  decisionDepositWho: string | null;
  enactment?: { type: "at" | "after"; block: number };
  undecidingTimeout?: number;
};

export type RefundableDeposit = "decision" | "submission";

export function refundableDeposits({ phase, proposer, decisionDepositWho }: Pick<Referendum, "phase" | "proposer" | "decisionDepositWho">): RefundableDeposit[] {
  const canRefundSubmission = phase === "approved" || phase === "cancelled";
  const canRefundDecision = canRefundSubmission || phase === "rejected" || phase === "timedOut";
  const deposits: RefundableDeposit[] = [];
  if (canRefundDecision && decisionDepositWho) deposits.push("decision");
  // The proposer on a terminal chain record comes from its remaining submission deposit.
  if (canRefundSubmission && proposer) deposits.push("submission");
  return deposits;
}

/* eslint-disable @typescript-eslint/no-explicit-any */
export function parseReferendumInfo(index: number, info: any): Referendum | null {
  if (info.isNone !== undefined && info.isNone) return null;
  const v = info.unwrapOr ? info.unwrap() : info;

  const base: Referendum = {
    index,
    phase: "preparing",
    trackId: null,
    proposer: null,
    proposalHash: null,
    proposalLen: null,
    inlineHex: null,
    submittedAt: null,
    decidingSince: null,
    confirmingUntil: null,
    decidedAt: null,
    tally: null,
    decisionDepositWho: null,
  };

  if (v.isOngoing) {
    const o = v.asOngoing;
    base.trackId = o.track.toNumber();
    if (o.enactment?.isAt) base.enactment = { type: "at", block: o.enactment.asAt.toNumber() };
    else if (o.enactment?.isAfter) base.enactment = { type: "after", block: o.enactment.asAfter.toNumber() };
    base.submittedAt = o.submitted.toNumber();
    base.proposer = o.submissionDeposit.who.toString();
    if (o.proposal.isLookup) {
      base.proposalHash = o.proposal.asLookup.hash_.toHex();
      base.proposalLen = o.proposal.asLookup.len.toNumber();
    } else if (o.proposal.isInline) {
      base.inlineHex = o.proposal.asInline.toHex();
    } else if (o.proposal.isLegacy) {
      base.proposalHash = o.proposal.asLegacy.hash_.toHex();
    }
    base.decisionDepositWho = o.decisionDeposit.isSome
      ? o.decisionDeposit.unwrap().who.toString()
      : null;
    base.tally = {
      ayes: o.tally.ayes.toBn(),
      nays: o.tally.nays.toBn(),
      // Fellowship uses bareAyes instead of token issuance support.
      support: (o.tally.support ?? o.tally.bareAyes).toBn(),
    };
    if (o.deciding.isSome) {
      const d = o.deciding.unwrap();
      base.decidingSince = d.since.toNumber();
      base.confirmingUntil = d.confirming.isSome
        ? d.confirming.unwrap().toNumber()
        : null;
      base.phase = base.confirmingUntil !== null ? "confirming" : "deciding";
    } else {
      base.phase = o.inQueue.isTrue ? "queueing" : "preparing";
    }
    return base;
  }

  // Terminal variants: (moment, submissionDeposit?, decisionDeposit?) or moment only (killed)
  const terminal: [string, Phase][] = [
    ["isApproved", "approved"],
    ["isRejected", "rejected"],
    ["isCancelled", "cancelled"],
    ["isTimedOut", "timedOut"],
    ["isKilled", "killed"],
  ];
  for (const [flag, phase] of terminal) {
    if (v[flag]) {
      base.phase = phase;
      const data = v[`as${phase[0].toUpperCase()}${phase.slice(1)}`];
      // Killed is a bare moment; the others are tuples [moment, deposits...]
      const moment = phase === "killed" ? data : data[0];
      base.decidedAt = moment.toNumber();
      if (phase !== "killed") {
        base.proposer = data[1]?.isSome ? data[1].unwrap().who.toString() : null;
        base.decisionDepositWho = data[2]?.isSome ? data[2].unwrap().who.toString() : null;
      }
      return base;
    }
  }
  return base;
}

export async function fetchAllReferenda(api: ApiPromise): Promise<Referendum[]> {
  const entries = await api.query.referenda.referendumInfoFor.entries();
  const out: Referendum[] = [];
  for (const [key, info] of entries) {
    const index = (key.args[0] as any).toNumber();
    const parsed = parseReferendumInfo(index, info);
    if (parsed) out.push(parsed);
  }
  return out.sort((a, b) => b.index - a.index);
}

export async function fetchAllFellowshipReferenda(
  api: ApiPromise,
): Promise<Referendum[]> {
  const entries = await api.query.fellowshipReferenda.referendumInfoFor.entries();
  const out: Referendum[] = [];
  for (const [key, info] of entries) {
    const index = (key.args[0] as any).toNumber();
    const parsed = parseReferendumInfo(index, info);
    if (parsed) out.push(parsed);
  }
  return out.sort((a, b) => b.index - a.index);
}

export type DecodedCall = {
  root: DecodedCallNode;
  hex: string;
} | null;

async function preimageLength(api: ApiPromise, hash: string): Promise<number | null> {
  for (const storage of [api.query.preimage.requestStatusFor, api.query.preimage.statusFor]) {
    if (!storage) continue;
    const status = await storage(hash) as any;
    if (!status.isSome) continue;
    const value = status.unwrap();
    const len = value.isRequested ? (value.asRequested.maybeLen ?? value.asRequested.len)?.unwrapOrDefault()
      : value.isUnrequested ? value.asUnrequested.len : null;
    if (len && !len.isZero?.()) return len.toNumber();
  }
  return null;
}

async function resolveWhitelistPreimages(api: ApiPromise, root: DecodedCallNode) {
  const visited = new Set<string>();
  async function walk(value: DecodedCallValue) {
    if (Array.isArray(value)) {
      for (const item of value) await walk(item);
    } else if (isDecodedCallNode(value)) {
      const node = value;
      if (node.section === "whitelist" && node.method === "dispatchWhitelistedCall") {
        const hash = node.args.find((arg) => /^0x[\da-f]{64}$/i.test(String(arg.value)))?.value;
        if (typeof hash === "string" && !visited.has(hash) && visited.size < 8) {
          visited.add(hash);
          try {
            const lengthArg = node.args.find((arg) => arg.name.toLowerCase().includes("len"))?.value;
            const length = typeof lengthArg === "number" ? lengthArg : await preimageLength(api, hash);
            const preimage: any = length ? await api.query.preimage.preimageFor([hash, length]) : null;
            if (preimage?.isSome) {
              const call = api.registry.createType("Call", preimage.unwrap().toHex());
              const decoded = decodeCallTree(api.registry as unknown as CallRegistry, call.toJSON());
              node.args.push({ name: "resolved call", type: "Call", value: decoded });
            }
          } catch { /* Keep the hash visible if the nested preimage cannot be read. */ }
        }
      }
      for (const arg of node.args) await walk(arg.value);
    } else if (value && typeof value === "object") {
      for (const child of Object.values(value)) await walk(child);
    }
  }
  await walk(root);
}

export async function decodeProposal(
  api: ApiPromise,
  ref: Referendum,
  enrich = true,
): Promise<DecodedCall> {
  try {
    let hex = ref.inlineHex;
    if (!hex && ref.proposalHash) {
      const length = ref.proposalLen ?? await preimageLength(api, ref.proposalHash);
      if (length === null) return null;
      const pre = await api.query.preimage.preimageFor([
        ref.proposalHash,
        length,
      ]);
      if ((pre as any).isSome) hex = (pre as any).unwrap().toHex();
    }
    if (!hex) return null;
    const call = api.registry.createType("Call", hex);
    const root = decodeCallTree(api.registry as unknown as CallRegistry, call.toJSON());
    await resolveWhitelistPreimages(api, root);
    if (enrich) await enrichSailsMessages(root, resolveProgramIdlEntry);
    return {
      root,
      hex,
    };
  } catch {
    return null;
  }
}
