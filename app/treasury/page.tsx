"use client";

import Link from "next/link";
import { useState, useSyncExternalStore, type KeyboardEvent } from "react";
import BigNumber from "bignumber.js";
import { ArrowDownLeft, ArrowRight, ArrowUpRight, ChevronDown, Coins, Landmark, ListChecks, ScrollText } from "lucide-react";
import { Guilloche } from "@/components/Guilloche";
import { ErrorNotice } from "@/components/ErrorNotice";
import { ExplorerAccount, LedgerAmount, Money, QuoteSource, freshQuote, useVaraPrice, type Quote } from "@/components/TreasuryValues";
import { dateLabel, estimatedDate, estimatedEraDate } from "@/lib/chain/chain-clock";
import { sameAccount } from "@/lib/chain/address";
import { varaExplorerUrl } from "@/lib/chain/explorer";
import { useTreasury, useTreasuryFees, useTreasuryHistory } from "@/lib/chain/treasury-hooks";
import { proposalSummary, SPEND_TRACK_NAMES, TREASURY_OPERATING_TARGET } from "@/lib/chain/treasury";
import { displayTrackName } from "@/lib/chain/tracks";
import type { TreasuryEventDto } from "@/lib/server/treasury-events";
import { latestSpendPayment, payoutState } from "@/lib/chain/treasury-spend";
import { blocksToDuration, DECIMALS } from "@/lib/chain/format";
import { useDecodedCall, useReferendaList } from "@/lib/chain/hooks";
import { ONGOING_PHASES, type Referendum } from "@/lib/chain/referenda";
import { referendumStage } from "@/components/referenda";

function PendingSpend({ referendum, quote }: { referendum: Referendum; quote?: Quote }) {
  const { data: call } = useDecodedCall(referendum);
  const { spends } = proposalSummary(call?.root);
  if (!spends.length) return null;
  return <li className="py-3 text-sm">
    <Link className="inline-flex items-center gap-1 font-medium text-accent-ink underline-offset-4 hover:underline" href={`/referenda/${referendum.index}`}>
      Referendum #{referendum.index} <ArrowUpRight size={14} aria-hidden />
    </Link>
    <p className="mt-1 text-muted">{referendumStage(referendum)}</p>
    {spends.map((spend, index) => <p key={index} className="mt-1">Requested spend · <Money amount={spend.amount} quote={quote} /></p>)}
  </li>;
}

function PendingSpends({ quote }: { quote?: Quote }) {
  const { data: referenda } = useReferendaList();
  return <ul aria-label="Pending treasury referenda" className="divide-y divide-line">
    {referenda?.filter(({ phase }) => ONGOING_PHASES.includes(phase)).map((referendum) =>
      <PendingSpend key={referendum.index} referendum={referendum} quote={quote} />)}
  </ul>;
}

function TxLink({ hash }: { hash: string | null | undefined }) {
  return hash ? <a className="text-accent-ink underline" href={varaExplorerUrl("extrinsic", hash)} target="_blank" rel="noreferrer">Transaction</a> : null;
}

const SECTION_LINKS = [
  ["spends", "Spending"], ["staking", "Staking"], ["operations", "Multisig"],
  ["infrastructure", "Infrastructure"], ["limits", "Track limits"], ["activity", "Activity"],
] as const;

type TreasurySection = typeof SECTION_LINKS[number][0];
const defaultSection: TreasurySection = "spends";

function subscribeToSection(onChange: () => void) {
  window.addEventListener("hashchange", onChange);
  return () => window.removeEventListener("hashchange", onChange);
}

function sectionFromHash(): TreasurySection {
  const hash = window.location.hash;
  return SECTION_LINKS.find(([id]) => hash === `#${id}`)?.[0] ?? defaultSection;
}

function selectSection(id: TreasurySection) {
  if (window.location.hash === `#${id}`) return;
  window.history.pushState(null, "", `#${id}`);
  window.dispatchEvent(new Event("hashchange"));
}

function handleTabKey(event: KeyboardEvent<HTMLButtonElement>, index: number) {
  const last = SECTION_LINKS.length - 1;
  const target = event.key === "Home" ? 0
    : event.key === "End" ? last
    : event.key === "ArrowRight" ? (index + 1) % SECTION_LINKS.length
    : event.key === "ArrowLeft" ? (index + last) % SECTION_LINKS.length
    : undefined;
  if (target === undefined) return;
  event.preventDefault();
  const id = SECTION_LINKS[target][0];
  selectSection(id);
  document.getElementById(`treasury-tab-${id}`)?.focus({ preventScroll: true });
}

function InflowRow({ event, quote, isFee }: { event: TreasuryEventDto; quote?: Quote; isFee: boolean }) {
  const [sender, , amount] = event.data;
  const value = new BigNumber(amount).shiftedBy(-DECIMALS);
  return <li className="grid grid-cols-[auto_minmax(0,1fr)] items-start gap-x-3 gap-y-2 py-3 sm:grid-cols-[auto_minmax(0,1fr)_auto]">
    <span className="flex size-8 items-center justify-center rounded-md bg-accent-soft text-accent-ink">
      <ArrowDownLeft size={16} aria-hidden />
    </span>
    <div className="min-w-0 text-sm">
      <p className="font-medium">{isFee ? "Network fees" : <>From <ExplorerAccount address={sender} /></>}</p>
      <p className="mt-0.5 text-xs text-muted"><time dateTime={event.timestamp}>{dateLabel(new Date(event.timestamp))}</time>{event.txHash ? <> · <TxLink hash={event.txHash} /></> : isFee ? <> · Block #{event.block.toLocaleString()}</> : null}</p>
    </div>
    <div className="col-start-2 min-w-0 text-sm tnum sm:col-start-3 sm:text-right">
      <p className="break-words font-semibold">+{value.toFormat()} <span className="text-xs text-muted">VARA</span></p>
      {quote && <p className="text-xs text-muted">≈ ${value.times(quote.usd).toFormat(2)}</p>}
    </div>
  </li>;
}

export default function TreasuryPage() {
  const activeSection = useSyncExternalStore(subscribeToSection, sectionFromHash, () => defaultSection);
  const panelProps = (id: TreasurySection) => ({
    role: "tabpanel",
    "aria-labelledby": `treasury-tab-${id}`,
    hidden: activeSection !== id,
    tabIndex: 0,
  });
  const live = useTreasury();
  const history = useTreasuryHistory();
  const [inflowFilter, setInflowFilter] = useState<"transfers" | "fees">("transfers");
  const [inflowLimit, setInflowLimit] = useState(5);
  const showFees = inflowFilter === "fees";
  const fees = useTreasuryFees(showFees);
  const quote = freshQuote(useVaraPrice());
  const treasury = live.data;
  if (live.isError && !treasury) return <ErrorNotice message="Treasury data is unavailable." onRetry={() => void live.refetch()} />;
  if (!treasury) return <div className="skeleton h-64" aria-busy="true" />;

  const { clock, pool, spends, multisig } = treasury;
  const { policy, headroom, commitments, liquid, protectedReserve } = treasury.budget;
  const shortfall = headroom !== null && BigInt(headroom) < BigInt(0);
  const estimated = policy === "unsupported";
  const events = history.data?.events.filter((event) => event.block <= clock.block) ?? [];
  const approval = (index: number) => events.find((event) => event.kind === "AssetSpendApproved" && event.spendIndex === index);
  const lifecycle = (index: number) => latestSpendPayment(events, index);
  const rewards = history.data?.rewards;
  const operations = events.filter((event) => ["Bonded", "Unbonded", "Withdrawn", "RolesUpdated", "StateChanged", "Nominated"].includes(event.kind));
  const inflows = (showFees ? fees.data?.fees : history.data?.deposits) ?? [];
  const inflowQuery = showFees ? fees : history;
  const inflowLabel = showFees ? "fees" : "transfers";
  const visibleSpends = [
    ...spends,
    ...events.filter((event) => event.kind === "AssetSpendApproved" && event.spendIndex !== null &&
      !spends.some(({ index }) => index === event.spendIndex) &&
      (Number(event.data[5]) <= clock.block || ["Paid", "AssetSpendVoided"].includes(lifecycle(event.spendIndex)?.kind ?? "")))
      .map((event) => ({
        index: event.spendIndex!, amount: event.data[2], beneficiary: event.data[3],
        validFrom: Number(event.data[4]), expireAt: Number(event.data[5]), status: "pending" as const,
      })),
  ];
  const isHistory = (spend: typeof visibleSpends[number]) => spend.expireAt <= clock.block ||
    spend.status === "attempted" || ["Paid", "AssetSpendVoided"].includes(lifecycle(spend.index)?.kind ?? "");
  const openSpends = visibleSpends.filter((spend) => !isHistory(spend));
  const pastSpends = visibleSpends.filter(isHistory);
  const unlocking = pool?.unlocking;
  const unlockingTotal = treasury.poolUnavailable || unlocking?.some((item) => item.amount === null)
    ? null : (unlocking ?? []).reduce((total, item) => total + BigInt(item.amount ?? 0), BigInt(0));
  const treasuryTotal = unlockingTotal !== null
    ? (BigInt(treasury.free) + BigInt(pool?.balance ?? 0) + unlockingTotal).toString() : undefined;
  const belowOperatingTarget = BigInt(liquid) < BigInt(TREASURY_OPERATING_TARGET);

  return <div className="space-y-6 anim-rise">
    <header className="rule-double relative isolate overflow-hidden pb-6">
      <Guilloche className="pointer-events-none absolute -top-40 -right-28 -z-10 size-[24rem] text-accent-ink/45 sm:-top-56 sm:size-[32rem]" />
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="label-serif mb-2 inline-flex items-center gap-2"><Landmark size={14} aria-hidden /> Vara Network</p>
          <h1 className="display text-balance text-4xl font-semibold leading-none sm:text-5xl">Community treasury</h1>
          <p className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-muted">
            <ExplorerAccount address={treasury.address} />
            <span className="inline-flex items-center gap-1.5 tnum">
              <span className={`size-1.5 rounded-full ${live.isError ? "bg-warn" : "live-dot bg-aye"}`} aria-hidden />
              Finalized block #{clock.block.toLocaleString()}
            </span>
          </p>
        </div>
        <Link href="/new?type=treasury" className="btn btn-primary"><Coins size={16} aria-hidden /> Request funding <ArrowRight size={14} aria-hidden /></Link>
      </div>
    </header>
    {live.isError && <ErrorNotice message="The snapshot could not be refreshed." onRetry={() => void live.refetch()} />}
    <section aria-label="Treasury balances" className="panel overflow-hidden">
      <div className="grid lg:grid-cols-[1.15fr_1fr]">
        <div className="min-w-0 border-b border-line bg-accent-soft/40 p-5 sm:p-6 lg:border-r lg:border-b-0">
          <p className={shortfall ? "label-serif text-warn" : "label-serif"}>{headroom === null ? "Budget not available"
            : shortfall ? estimated ? "Estimated shortfall" : "Treasury shortfall"
            : policy === "active" ? "Available after commitments and reserve"
            : estimated ? "Estimated balance after commitments" : "Balance after commitments"}</p>
          {headroom !== null && <LedgerAmount amount={shortfall ? headroom.slice(1) : headroom} quote={quote} exact className="my-3 text-3xl leading-tight sm:text-4xl" />}
          <p className="max-w-sm text-sm text-muted">
            {policy === "active" ? "Settlement policy active. Approved commitments include expired spends until cleared on chain."
              : estimated ? "Settlement policy unsupported at this block. Commitments are a legacy estimate from open spend records, not an on-chain budget."
              : "Settlement policy inactive. No reserve is enforced."}
            {commitments === null && " The on-chain commitment counter is not initialized."}
          </p>
          {shortfall && <p className="mt-2 max-w-sm text-sm text-warn">
            {unlocking?.length ? "A pool withdrawal is in progress. See Staking for availability."
              : treasury.poolUnavailable ? "Pool withdrawal data is unavailable." : "No pool withdrawal is recorded."}
          </p>}
        </div>
        <dl className="divide-y divide-line px-5 sm:px-6">
          {([
            ["Liquid balance", liquid, null],
            [estimated ? "Estimated commitments" : "On-chain commitments", commitments, "Not initialized"],
            ["Protected settlement reserve", protectedReserve, estimated ? "Unsupported" : "Inactive"],
            ["Staked in pool", pool?.balance, treasury.poolUnavailable ? "Unavailable" : "No pool"],
            ["Unlocking from pool", unlockingTotal?.toString(), "Unavailable"],
            ["Total treasury funds", treasuryTotal, "Unavailable"],
          ] as const).map(([label, amount, missing], index) => <div key={label} className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 py-3">
            <dt className="text-sm text-muted">{label}</dt>
            <dd className="min-w-0 text-right text-lg">{amount == null
              ? <span className="text-sm text-muted">{missing}</span>
              : <LedgerAmount amount={amount} quote={quote} exact={index < 3} />}
              {label === "Unlocking from pool" && pool && pool.unlocking.length > 0 && <p className="text-xs text-muted">
                {pool.unlocking.some((item) => item.ready) ? "Funds ready to return" : `Next unlock around ${dateLabel(estimatedEraDate(clock, Math.min(...pool.unlocking.map((item) => item.era)), pool))}`}
              </p>}
            </dd>
          </div>)}
        </dl>
      </div>
      <footer className="flex flex-wrap justify-between gap-x-4 gap-y-1 border-t border-line px-5 py-3 sm:px-6">
        <QuoteSource quote={quote} />
        <p className={belowOperatingTarget ? "text-xs text-warn" : "text-xs text-muted"}>
          Operating target (planning only) · <Money amount={TREASURY_OPERATING_TARGET} />{belowOperatingTarget ? " · Liquid balance below target" : ""}
        </p>
        {clock.hash && <p className="basis-full text-xs text-muted">
          <a className="text-accent-ink underline underline-offset-2" href={varaExplorerUrl("block", clock.hash)} target="_blank" rel="noreferrer">Verify finalized snapshot in Vara Explorer</a>
          {" · "}<time dateTime={new Date(clock.timestamp).toISOString()}>{new Date(clock.timestamp).toLocaleString("en-GB", {
            dateStyle: "medium", timeStyle: "long", timeZone: "UTC",
          })}</time>
          {" · Runtime spec "}{treasury.specVersion}
        </p>}
      </footer>
    </section>
    <nav aria-label="Treasury sections" role="tablist" className="panel sticky top-14 z-[calc(var(--z-sticky)-1)] grid grid-cols-3 gap-1 p-1.5 sm:flex sm:flex-wrap">
      {SECTION_LINKS.map(([id, label], index) => (
        <button key={id} type="button" role="tab" id={`treasury-tab-${id}`} aria-controls={id}
          aria-selected={activeSection === id} tabIndex={activeSection === id ? 0 : -1}
          onClick={() => selectSection(id)} onKeyDown={(event) => handleTabKey(event, index)}
          className={`btn justify-center !border-transparent !px-1 !py-2 !text-xs sm:!px-3 sm:!text-sm ${activeSection === id ? "bg-accent-soft text-accent-ink" : "btn-ghost"}`}>{label}</button>
      ))}
    </nav>
    <section id="spends" {...panelProps("spends")} className="panel scroll-mt-36 sm:scroll-mt-28 p-5 sm:p-6">
      <header className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h2 className="display text-xl font-semibold">Approved spends</h2>
        <span className="text-xs text-muted">{openSpends.length} open</span>
      </header>
      {visibleSpends.length === 0 && <div className="flex items-start gap-3 rounded-md border border-dashed border-line-strong p-4">
        <ListChecks className="mt-0.5 shrink-0 text-accent-ink" size={18} aria-hidden />
        <div>
          <p className="font-medium">No approved spends</p>
          <p className="mt-1 text-sm text-muted">Once a spending proposal passes and executes, its payout window will appear here.</p>
          <Link className="mt-2 inline-flex items-center gap-1 text-sm font-medium text-accent-ink underline-offset-4 hover:underline" href="/referenda">
            Browse referenda <ArrowUpRight size={14} aria-hidden />
          </Link>
        </div>
      </div>}
      {activeSection === "spends" && <PendingSpends quote={quote} />}
      {([["Open", openSpends], ["History", pastSpends]] as const).map(([label, rows]) => rows.length > 0 &&
      <div key={label} className="mt-4">
      <h3 className="label-serif">{label}</h3>
      <ul className="divide-y divide-line">{rows.map((spend) => {
        const approved = approval(spend.index);
        const payment = lifecycle(spend.index);
        const status = payoutState({ spend, block: clock.block, validFrom: spend.validFrom, expires: spend.expireAt,
          budget: treasury.budget, unlocking, paid: payment?.kind === "Paid", voided: payment?.kind === "AssetSpendVoided" });
        const tone = status === "Paid" || status === "Ready for payout" ? "text-aye"
          : status === "Voided" || status === "Expired · not paid" ? "text-nay" : "text-warn";
        return <li key={spend.index} className="grid gap-3 py-4 text-sm sm:grid-cols-[1fr_auto]">
          <div className="space-y-1">
            <LedgerAmount amount={spend.amount} quote={quote} exact className="text-xl" />
            <p>To <ExplorerAccount address={spend.beneficiary} /></p>
            <p className="text-xs text-muted">Spend #{spend.index}{approved?.refIndex != null && <> · <Link className="text-accent-ink underline" href={`/referenda/${approved.refIndex}`}>Referendum #{approved.refIndex}</Link></>}{approved?.refIndex == null && <span className="text-nay"> · No linked referendum</span>}</p>
          </div>
          <div className="space-y-1 sm:text-right">
            <p className={`font-semibold ${tone}`}>{status}</p>
            <p className="text-xs text-muted" title={`Block #${spend.validFrom}`}>Payable from · {estimatedDate(clock, spend.validFrom) ? `≈ ${dateLabel(estimatedDate(clock, spend.validFrom))}` : `#${spend.validFrom}`}</p>
            <p className="text-xs text-muted" title={`Block #${spend.expireAt}`}>Payout deadline · {estimatedDate(clock, spend.expireAt) ? `≈ ${dateLabel(estimatedDate(clock, spend.expireAt))}` : `#${spend.expireAt}`}</p>
            {payment?.kind === "Paid" && <p className="text-xs text-muted">Paid {dateLabel(new Date(payment.timestamp))} · Block #{payment.block.toLocaleString()}</p>}
            <TxLink hash={payment?.txHash} />
          </div>
        </li>;
      })}</ul></div>)}
    </section>
    <section id="staking" {...panelProps("staking")} className="panel scroll-mt-36 sm:scroll-mt-28 p-5 sm:p-6">
      <h2 className="display mb-3 text-xl font-semibold">Treasury staking pool</h2>
      {pool ? <div className="space-y-3 text-sm">
        <p>Pool #{pool.id} · {pool.state === "Blocked" ? "Closed to new members" : pool.state} · {pool.members} {pool.members === 1 ? "member" : "members"}</p>
        {(pool.state === "Open" || (pool.members ?? 0) > 1) && <p className="text-nay">The treasury pool should be closed to new members and have one member.</p>}
        <p className="text-muted">{pool.claimPermission === "Permissioned" ? "Only the treasury can claim its pool rewards." : `Reward claim access: ${pool.claimPermission}`}</p>
        {pool.roles && <dl>{Object.entries(pool.roles).map(([role, address]) => <div key={role} className="flex gap-2"><dt className="capitalize text-muted">{role}</dt><dd>{typeof address === "string" ? <ExplorerAccount address={address} /> : "—"}</dd></div>)}</dl>}
        <div><h3 className="font-medium">Funds unlocking</h3>
          {pool.unlocking.length ? <ul>{pool.unlocking.map((item) => <li key={item.era}>
            {item.amount === null ? "Amount unavailable" : <Money amount={item.amount} quote={quote} />} · <span title={`Era ${item.era}`}>{item.ready ? "Ready to return to the treasury" : `Unlocks around ${dateLabel(estimatedEraDate(clock, item.era, pool))}`}</span>
          </li>)}</ul> : <p className="text-muted">No scheduled withdrawals.</p>}
        </div>
        <div><h3 className="font-medium">Nominated validators</h3>
          {pool.validators.length ? <ul>{pool.validators.map((validator) => {
            const offline = events.find((event) => event.kind === "ValidatorsOffline" && event.data.some((address) => sameAccount(address, validator.address)));
            const slash = events.find((event) => event.kind === "ValidatorSlashed" && sameAccount(event.data[0], validator.address));
            return <li key={validator.address}><ExplorerAccount address={validator.address} /> · {validator.commission}% commission · {validator.active ? "In active set" : <span className="text-warn">Inactive · earns no rewards</span>}
              {offline && <span className="text-warn"> · Offline reported {dateLabel(new Date(offline.timestamp))}</span>}
              {slash && <span className="text-nay"> · Slashed {dateLabel(new Date(slash.timestamp))}</span>}
            </li>;
          })}</ul>
            : <p className="text-muted">No nominations recorded.</p>}
        </div>
        {pool.pendingRewards !== null && <p>Pending rewards · <Money amount={pool.pendingRewards} quote={quote} /></p>}
        {rewards && history.data?.trackingSince && <>
          <p>Rewards claimed in last 30 days (indexed) · <Money amount={rewards.month} quote={quote} /></p>
          <p>Rewards claimed since coverage began · <Money amount={rewards.total} quote={quote} /></p>
          {rewards.latest && <p>Most recent indexed reward claim · {dateLabel(new Date(rewards.latest))}</p>}
        </>}
      </div> : <p className="text-sm text-muted">{treasury.poolUnavailable ? "Pool data unavailable." : "The treasury does not currently belong to a pool."}</p>}
    </section>
    <section id="operations" {...panelProps("operations")} className="panel scroll-mt-36 sm:scroll-mt-28 p-5 sm:p-6">
      <h2 className="display mb-3 text-xl font-semibold">Operations multisig</h2>
      {multisig ? <div className="space-y-2 text-sm">
        <p>Multisig address · <ExplorerAccount address={multisig.address} /></p>
        <p className="font-medium">Members · {multisig.threshold} of {multisig.signers.length} must sign</p>
        <ul>{multisig.signers.map((address) => <li key={address}><ExplorerAccount address={address} /></li>)}</ul>
        <p>Starts withdrawals, returns unlocked funds to the treasury, adds funds to the pool and nominates validators. Grant recipients are decided by referendum.</p>
      </div> : <p className="text-sm text-muted">Multisig membership has not been configured.</p>}
      {!!pool?.proxies.length && <h3 className="mt-4 text-sm font-medium">Treasury proxies</h3>}
      {pool?.proxies.map((proxy) => <p key={`${proxy.delegate}-${proxy.proxyType}`} className="text-sm">
        <ExplorerAccount address={proxy.delegate} /> · {proxy.proxyType === "TreasuryPoolWithdraw" ? "Can return unlocked funds to the treasury"
          : proxy.proxyType === "TreasuryPoolOperator" ? "Can manage pool deposits and withdrawals" : proxy.proxyType}</p>)}
      {operations.length > 0 && <ul className="mt-3 divide-y divide-line">{operations.map((event) => <li key={`${event.block}:${event.ordinal}`} className="py-2 text-sm">
        {event.kind === "Unbonded" || event.kind === "Withdrawn" ? <>
          {event.kind === "Unbonded" ? "Pool withdrawal started" : "Funds returned to treasury"} · <Money amount={event.data[2]} quote={quote} />
        </> : event.kind}
        {event.refIndex !== null && <> · <Link href={`/referenda/${event.refIndex}`}>Referendum #{event.refIndex}</Link></>}
        {" · "}{dateLabel(new Date(event.timestamp))} <TxLink hash={event.txHash} />
        {event.kind === "Nominated" && <ul className="mt-1 pl-3">{event.data.map((address) => <li key={address}><ExplorerAccount address={address} /></li>)}</ul>}
      </li>)}</ul>}
    </section>
    <section id="infrastructure" {...panelProps("infrastructure")} className="panel scroll-mt-36 p-5 sm:scroll-mt-28 sm:p-6">
      <h2 className="display mb-3 text-xl font-semibold">Validators and infrastructure</h2>
      <p className="text-sm">{treasury.infrastructure ? <>
        ${treasury.infrastructure.usd.toLocaleString("en-US")}
        {" is required by "}<time dateTime={treasury.infrastructure.due}>
          {new Intl.DateTimeFormat("en-US", { dateStyle: "long", timeZone: "UTC" }).format(new Date(treasury.infrastructure.due))}
        </time>.
        {quote && <> (≈ {new BigNumber(treasury.infrastructure.usd).div(quote.usd).toFormat(0)} VARA)</>}
      </> : "Funding estimate and deadline have not been configured."}</p>
    </section>
    <section id="limits" {...panelProps("limits")} className="panel scroll-mt-36 sm:scroll-mt-28 p-5 sm:p-6">
      <h2 className="display mb-2 text-xl font-semibold">Track limits</h2>
      <p className="mb-4 text-sm text-muted">Each cap applies to one referendum. The support threshold reaches its minimum at the end of voting.</p>
      <ul className="divide-y divide-line">
        <li aria-hidden className="label-serif hidden gap-4 pb-2 sm:grid sm:grid-cols-[1fr_1fr_1fr]"><span>Track</span><span>Spending cap</span><span>Minimum support</span></li>
        {[...SPEND_TRACK_NAMES, "root"].map((track) => {
          const timing = treasury.trackTiming?.[track];
          return <li key={track} className="grid gap-2 py-3 text-sm sm:grid-cols-[1fr_1fr_1fr] sm:gap-4">
          <div>
            <h3 className="font-medium">{displayTrackName(track)}</h3>
            {timing && <p className="mt-1 text-xs text-muted">
              {blocksToDuration(timing.decisionPeriod)} voting period · {timing.maxDeciding} concurrent referenda
            </p>}
          </div>
          <dl className="grid grid-cols-2 gap-2 sm:col-span-2 sm:gap-4">
            <div className="min-w-0">
              <dt className="text-xs text-muted sm:sr-only">Spending cap</dt>
              <dd>{treasury.limits?.[track] ? <LedgerAmount amount={treasury.limits[track]} quote={quote} /> : track === "root" ? "No track cap" : "Unavailable"}</dd>
            </div>
            <div className="min-w-0">
              <dt className="text-xs text-muted sm:sr-only">Minimum support</dt>
              <dd>{treasury.support[track] ? <LedgerAmount amount={treasury.support[track]} quote={quote} /> : "Unavailable"}</dd>
            </div>
          </dl>
        </li>;
        })}
      </ul>
    </section>
    <section id="activity" {...panelProps("activity")} className="panel scroll-mt-36 p-5 sm:scroll-mt-28 sm:p-6">
      <header className="mb-3 flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="display text-xl font-semibold">Treasury activity</h2>
          <p className="mt-1 text-sm text-muted">{showFees ? "Network fees received by the treasury" : "Incoming transfers to the treasury"}</p>
        </div>
        <div role="group" aria-label="Filter treasury inflows" className="inline-flex gap-1 rounded-md bg-surface-2 p-1">
          {(["transfers", "fees"] as const).map((filter) => (
            <button key={filter} type="button" aria-pressed={inflowFilter === filter}
              className={`btn !px-3 !py-1.5 ${inflowFilter === filter ? "bg-accent-soft text-accent-ink" : "text-muted hover:bg-surface hover:text-ink"}`}
              onClick={() => {
                if (inflowFilter === filter) return;
                setInflowFilter(filter);
                setInflowLimit(5);
              }}>
              {filter === "fees" ? "Fees" : "Transfers"}
            </button>
          ))}
        </div>
      </header>
      {inflowQuery.isError && <ErrorNotice compact message="Treasury activity is unavailable." onRetry={() => void inflowQuery.refetch()} />}
      {!inflowQuery.isError && inflows.length === 0 && <div aria-live="polite" className="mt-3 flex items-center gap-2 rounded-md border border-dashed border-line-strong p-3 text-sm text-muted">
        <ScrollText size={16} className="shrink-0" aria-hidden />
        {inflowQuery.isPending ? `Loading ${inflowLabel}…` : showFees ? "No fees in the indexed history."
          : history.data?.trackingSince ? "No incoming transfers in the indexed history." : "Incoming transfers will appear as blocks are indexed."}
      </div>}
      {inflows.length > 0 && <>
        <ul id="treasury-inflows" className="divide-y divide-line">
          {inflows.slice(0, inflowLimit).map((event) => <InflowRow key={`${event.block}:${event.ordinal}`} event={event} quote={quote} isFee={showFees} />)}
        </ul>
        {inflows.length > 5 && <div className="flex flex-wrap items-center gap-3 border-t border-line pt-3">
          {inflowLimit < inflows.length && <button type="button" className="btn btn-ghost" aria-controls="treasury-inflows" onClick={() => setInflowLimit((count) => count + 5)}>
            Show more {inflowLabel} <ChevronDown size={14} aria-hidden />
          </button>}
          {inflowLimit > 5 && <button type="button" className="btn btn-ghost" aria-controls="treasury-inflows" onClick={() => setInflowLimit(5)}>Show less</button>}
          <span className="text-xs text-muted" aria-live="polite">{Math.min(inflowLimit, inflows.length)} of {inflows.length}{inflows.length === 50 ? " latest" : ""}</span>
        </div>}
      </>}
      {events.some((event) => event.kind === "Paid" || event.kind === "PaidOut") && <div className="mt-5 border-t border-line pt-3">
        <h3 className="label-serif">Payouts and staking rewards</h3>
        <ul className="divide-y divide-line">{events.filter((event) => event.kind === "Paid" || event.kind === "PaidOut").map((event) => {
          const amount = event.kind === "Paid" && event.spendIndex !== null ? approval(event.spendIndex)?.data[2]
            : event.kind === "PaidOut" ? event.data[2] : undefined;
          return <li key={`${event.block}:${event.ordinal}`} className="py-2 text-sm">
            {event.kind === "Paid" ? `${event.spendIndex !== null && lifecycle(event.spendIndex) === event ? "Payout" : "Payout attempt"} · spend #${event.spendIndex}` : "Staking rewards claimed"}
            {amount && <> · <Money amount={amount} quote={quote} /></>}
            {" · "}{dateLabel(new Date(event.timestamp))} <TxLink hash={event.txHash} />
          </li>;
        })}</ul>
      </div>}
    </section>
  </div>;
}
