import { createKeyMulti, encodeAddress } from "@polkadot/util-crypto";
import type { ApiPromise } from "@polkadot/api";
import type { ApiDecoration } from "@polkadot/api/types";
import type { Option, u128 } from "@polkadot/types";
import type { PalletNominationPoolsPoolMember, PalletNominationPoolsSubPools } from "@polkadot/types/lookup";
import { getArchiveApi, getServerApi } from "./chain";
import { readChainClock } from "../chain/chain-clock";
import { getTracks } from "../chain/tracks";
import { poolBondedAccount, requiredSupport, spendLimits, TREASURY_ADDRESS } from "../chain/treasury";

import { sameAccount } from "../chain/address";
import { SS58_PREFIX } from "../chain/format";
import { readSpend } from "../chain/treasury-spend";
import { treasuryBudget } from "../chain/treasury-budget";

function configuredJson(value?: string): unknown {
  try { return JSON.parse(value ?? "null"); } catch { return null; }
}

function infrastructurePlan() {
  const value = configuredJson(process.env.VARA_TREASURY_INFRASTRUCTURE) as { usd?: unknown; due?: unknown } | null;
  if (!value || typeof value.usd !== "number" || !Number.isFinite(value.usd) || value.usd <= 0 ||
    typeof value.due !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value.due)) return null;
  const date = new Date(value.due);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value.due ? { usd: value.usd, due: value.due } : null;
}

function multisigConfig() {
  const value = configuredJson(process.env.VARA_TREASURY_MULTISIG) as { threshold?: unknown; signers?: unknown; address?: unknown } | null;
  if (!value || typeof value.threshold !== "number" || !Number.isInteger(value.threshold) ||
      !Array.isArray(value.signers) || value.threshold < 2 || value.threshold > value.signers.length ||
      !value.signers.every((signer): signer is string => typeof signer === "string") || typeof value.address !== "string") return null;
  try {
    const signers = value.signers.map((signer) => encodeAddress(signer, SS58_PREFIX));
    if (new Set(signers).size !== signers.length) return null;
    const address = encodeAddress(createKeyMulti(signers, value.threshold), SS58_PREFIX);
    return sameAccount(address, value.address) ? { address, threshold: value.threshold, signers } : null;
  } catch {
    return null;
  }
}

export function poolUnlocking(
  unbondingEras: PalletNominationPoolsPoolMember["unbondingEras"],
  pools: PalletNominationPoolsSubPools | null,
  currentEra: number,
) {
  // The two storage reads decode era keys into separate codec objects.
  const poolsByEra = new Map(Array.from(pools?.withEra ?? [], ([era, pool]) => [era.toNumber(), pool] as const));
  return Array.from(unbondingEras, ([unlockEra, memberPoints]) => {
    const era = unlockEra.toNumber();
    const pool = poolsByEra.get(era) ?? pools?.noEra;
    const totalPoints = pool?.points.toBigInt() ?? BigInt(0);
    return {
      era, ready: era <= currentEra,
      amount: pool && totalPoints > BigInt(0)
        ? (memberPoints.toBigInt() * pool.balance.toBigInt() / totalPoints).toString()
        : null,
    };
  });
}

/* eslint-disable @typescript-eslint/no-explicit-any */
async function readPool(at: ApiDecoration<"promise">, block: number, memberAddress: string) {
  const member = await at.query.nominationPools.poolMembers(memberAddress);
  if (member.isNone) return null;
  const { poolId, points, unbondingEras } = member.unwrap();
  const id = poolId.toNumber();
  const bondedAccount = poolBondedAccount(at.consts.nominationPools.palletId.toHex(), id);
  const [bonded, subPools, currentEra, activeEra, eraStart, balance, nominations, proxies, claimed, activeValidators, permission] = await Promise.all([
    at.query.nominationPools.bondedPools(id),
    at.query.nominationPools.subPoolsStorage(id),
    at.query.staking.currentEra(),
    at.query.staking.activeEra(),
    at.query.staking.erasStartSessionIndex.entries(),
    at.call.nominationPoolsApi.pointsToBalance(id, points),
    at.query.staking.nominators(bondedAccount),
    at.query.proxy.proxies(memberAddress),
    at.call.nominationPoolsApi.pendingRewards(memberAddress),
    at.query.session.validators(),
    at.query.nominationPools.claimPermissions(memberAddress),
  ]) as any[];
  const era = currentEra.unwrapOrDefault().toNumber();
  const eraStarts = eraStart.map(([key, value]: any) => [key.args[0].toNumber(), (value.unwrapOrDefault?.() ?? value).toNumber()] as const)
    .sort((a: number[], b: number[]) => b[0] - a[0]);
  const [start, previous] = eraStarts;
  const sessionLength = Number(at.consts.babe?.epochDuration?.toString());
  const blocksPerEra = start && previous ? (start[1] - previous[1]) * sessionLength / (start[0] - previous[0]) : null;
  const activeStart = activeEra.isSome && activeEra.unwrap().start.isSome
    ? Number(activeEra.unwrap().start.unwrap().toString()) : null;
  const activeIndex = activeEra.isSome ? activeEra.unwrap().index.toNumber() : null;
  const unlocking = poolUnlocking(unbondingEras, subPools.isSome ? subPools.unwrap() : null, era);
  const active = new Set(Array.from(activeValidators as Iterable<any>, (address) => address.toHex()));
  const targets = nominations.isSome ? Array.from(nominations.unwrap().targets as Iterable<any>) : [];
  const validators = await Promise.all(targets.map(async (address) => {
    const prefs: any = await at.query.staking.validators(address);
    return { address: address.toString(), active: active.has(address.toHex()), commission: Number(prefs.commission.toString()) / 1e7 };
  }));
  return {
    id, balance: balance.toString(), unlocking, era, activeIndex, activeStart,
    claimPermission: permission.type as string,
    blocksPerEra: blocksPerEra && Number.isFinite(blocksPerEra) ? blocksPerEra : null,
    atBlock: block,
    state: bonded.isSome ? bonded.unwrap().state.type as string : null,
    roles: bonded.isSome ? bonded.unwrap().roles.toHuman() as Record<string, string> : null,
    members: bonded.isSome ? bonded.unwrap().memberCounter.toNumber() as number : null,
    validators, proxies: proxies[0].toHuman() as Array<{ delegate: string; proxyType: string; delay: string }>,
    pendingRewards: claimed.toString(),
  };
}

export async function treasurySnapshot() {
  const api = await getServerApi();
  const hash = await api.rpc.chain.getFinalizedHead();
  const [at, header] = await Promise.all([api.at(hash), api.rpc.chain.getHeader(hash)]);
  const block = header.number.toNumber();
  const [account, rows, total, inactive, clock, poolResult, reserve, outstanding] = await Promise.all([
    at.query.system.account(TREASURY_ADDRESS),
    at.query.treasury.spends.entries(),
    at.query.balances.totalIssuance(),
    at.query.balances.inactiveIssuance(),
    readChainClock(api, hash.toHex(), block, getArchiveApi),
    readPool(at, block, TREASURY_ADDRESS).then((pool) => ({ pool, poolUnavailable: false }), () => ({ pool: null, poolUnavailable: true })),
    at.query.treasury.settlementReserve?.<Option<u128>>(),
    at.query.treasury.outstandingCommitments?.<Option<u128>>(),
  ]);
  const tracks = getTracks(at as unknown as ApiPromise);
  const issuance = total.toBn().sub(inactive.toBn());
  // At the upgrade block, the runtime that executed it can differ from the new state runtime.
  const specVersion = at.runtimeVersion.specVersion.toNumber();
  const limits = spendLimits(specVersion, configuredJson(process.env.VARA_TREASURY_LIMITS));
  const spends = rows.flatMap(([key, row]: any) => row.isSome ? [readSpend(key.args[0].toNumber(), row.unwrap())] : []);
  const { data } = account;
  const budget = treasuryBudget({
    free: BigInt(data.free.toString()),
    frozen: BigInt(data.frozen.toString()),
    reserved: BigInt(data.reserved.toString()),
    existentialDeposit: BigInt(at.consts.balances.existentialDeposit.toString()),
  }, reserve, outstanding, spends, block);
  return {
    address: TREASURY_ADDRESS, clock, specVersion, limits, spends, budget,
    free: data.free.toString(),
    support: Object.fromEntries(tracks.map((track) => [track.name, requiredSupport(track, issuance)])),
    trackTiming: Object.fromEntries(tracks.map(({ name, decisionPeriod, maxDeciding }) => [name, { decisionPeriod, maxDeciding }])),
    payoutPeriod: Number(at.consts.treasury.payoutPeriod.toString()),
    infrastructure: infrastructurePlan(),
    multisig: multisigConfig(),
    ...poolResult,
  };
}
export type TreasurySnapshot = Awaited<ReturnType<typeof treasurySnapshot>>;
