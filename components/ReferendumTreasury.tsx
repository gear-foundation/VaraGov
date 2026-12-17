"use client";

import { useRef, useState, type ReactNode } from "react";
import { BadgeCheck, ChevronDown, CircleAlert } from "lucide-react";
import { useQueryClient } from "@tanstack/react-query";
import { blake2AsHex } from "@polkadot/util-crypto";
import { useApi } from "@/lib/chain/ApiProvider";
import { useWallet } from "@/lib/chain/wallet";
import { isTxPending, TX_LABEL, useSendTx } from "@/lib/chain/tx";
import { sameAccount } from "@/lib/chain/address";
import { varaExplorerUrl } from "@/lib/chain/explorer";
import { canClaim, latestSpendPayment, payoutState, type TreasurySpend } from "@/lib/chain/treasury-spend";
import { payoutShortfall, poolUnlockingTotal } from "@/lib/chain/treasury-budget";
import { parseVaraAmount } from "@/lib/chain/amount";
import { useTreasury, useTreasuryHistory } from "@/lib/chain/treasury-hooks";
import { enactmentBlock, nextReferendumStage } from "@/lib/chain/referendum-timing";
import { dateLabel, estimatedDate, estimatedEraDate } from "@/lib/chain/chain-clock";
import { proposalSummary, TREASURY_OPERATING_TARGET, type ProposedSpend } from "@/lib/chain/treasury";
import type { TreasurySnapshot } from "@/lib/server/treasury";
import type { RefContent } from "@/lib/content";
import type { Referendum, DecodedCall } from "@/lib/chain/referenda";
import type { TrackInfo } from "@/lib/chain/tracks";
import type { ReferendumOutlook } from "@/lib/chain/referendum-outlook";
import { CallViewer } from "./CallViewer";
import { ExplorerAccount, LedgerAmount, Money, QuoteSource, freshQuote, useVaraPrice, type Quote } from "./TreasuryValues";

function PayoutButton({ spend, snapshot }: { spend: TreasurySpend; snapshot: TreasurySnapshot }) {
  const { api, connected } = useApi();
  const { account } = useWallet();
  const { status, send } = useSendTx();
  const queries = useQueryClient();
  const [error, setError] = useState<string | null>(null);
  const inFlight = useRef(false);
  if (!sameAccount(account?.address, spend.beneficiary) || !canClaim(spend, snapshot.clock.block) || payoutShortfall(snapshot.budget, spend.amount) !== BigInt(0)) return null;
  return <div className="mt-2">
    <button type="button" className="btn btn-primary" disabled={!connected || !api || isTxPending(status) || status.state === "finalized"}
      onClick={async () => {
        if (!api || !connected || inFlight.current) return;
        inFlight.current = true;
        setError(null);
        try {
          const response = await fetch("/api/treasury?fresh=1", { cache: "no-store" });
          if (!response.ok) throw new Error("Snapshot unavailable");
          const latest: TreasurySnapshot = await response.json();
          const match = latest.spends.find((item) => item.index === spend.index);
          if (!match || !canClaim(match, latest.clock.block) || match.amount !== spend.amount ||
              !sameAccount(match.beneficiary, account?.address) || payoutShortfall(latest.budget, match.amount) !== BigInt(0)) {
            setError("The spend is no longer ready for payout. The treasury state was refreshed.");
            return;
          }
          await send(api.tx.treasury.payout(spend.index));
        } catch {
          setError("Could not verify the payout. Try again after refreshing treasury data.");
        } finally {
          inFlight.current = false;
          await Promise.all([
            queries.invalidateQueries({ queryKey: ["treasury"] }),
            queries.invalidateQueries({ queryKey: ["treasury-history"] }),
          ]);
        }
      }}>{isTxPending(status) ? TX_LABEL[status.state] : status.state === "finalized" ? "Payout finalized" : "Claim payout"}</button>
    {(error || status.state === "error") && <p className="mt-1 text-nay" role="alert">{error ?? (status.state === "error" ? status.message : "")}</p>}
  </div>;
}

function Funding({ item, treasury, quote, expectedEnactment, confirming, awaitingApproval }: {
  item: ProposedSpend; treasury: TreasurySnapshot; quote?: Quote; expectedEnactment: number | null; confirming: boolean;
  awaitingApproval: boolean;
}) {
  const { policy, headroom, protectedReserve } = treasury.budget;
  if (headroom === null) return <p className="mt-2 text-sm text-muted">Funding estimates are unavailable until the treasury’s outstanding commitments are recorded.</p>;
  const zero = BigInt(0);
  const amount = BigInt(item.amount);
  const balance = BigInt(headroom);
  const gap = amount - balance;
  const pool = treasury.poolUnavailable ? null : treasury.pool;
  const pending = treasury.poolUnavailable ? null : poolUnlockingTotal(pool?.unlocking);
  const remaining = pending === null ? gap : gap - pending;
  const unlocking = gap > zero && pool ? [...pool.unlocking].sort((a, b) => a.era - b.era) : [];
  let gapAtUnlock = gap;
  let coveringWithdrawal: (typeof unlocking)[number] | undefined;
  for (const withdrawal of unlocking) {
    if (withdrawal.amount === null) continue;
    gapAtUnlock -= BigInt(withdrawal.amount);
    if (gapAtUnlock <= zero) {
      coveringWithdrawal = withdrawal;
      break;
    }
  }
  const expectedStart = expectedEnactment === null ? null : Math.max(expectedEnactment, item.validFrom ?? 0);
  const enactmentDate = estimatedDate(treasury.clock, expectedStart);
  const unlockDate = coveringWithdrawal && pool ? coveringWithdrawal.ready ? new Date(treasury.clock.timestamp)
    : estimatedEraDate(treasury.clock, coveringWithdrawal.era, pool) : null;
  const approvalDate = policy === "active" && gap > zero ? estimatedDate(treasury.clock, expectedEnactment) : null;
  const fundsInTime = gap <= zero || (unlockDate && (policy !== "active" || (approvalDate && unlockDate <= approvalDate)));
  const payoutDate = enactmentDate && fundsInTime
    ? new Date(Math.max(enactmentDate.getTime(), unlockDate?.getTime() ?? 0)) : null;
  const deadline = expectedStart === null ? null : estimatedDate(treasury.clock, expectedStart + treasury.payoutPeriod);
  const operatingTarget = BigInt(TREASURY_OPERATING_TARGET);
  const enforcedReserve = BigInt(protectedReserve ?? 0);
  const planningBuffer = operatingTarget > enforcedReserve ? operatingTarget - enforcedReserve : zero;
  const requiredWithdrawal = pending === null ? null : remaining + planningBuffer;
  const showOperatingTarget = planningBuffer > zero && requiredWithdrawal !== null && requiredWithdrawal > zero;
  const canStartWithdrawal = confirming && pending === zero && requiredWithdrawal !== null && requiredWithdrawal > zero && pool && BigInt(pool.balance) > zero;
  return <div className="mt-2 space-y-1 text-sm">
    <p>Available in the treasury now · <Money amount={(balance > zero ? balance : zero).toString()} quote={quote} rounded />
      {policy === "unsupported" && <span className="text-muted"> · Uses estimated commitments</span>}
    </p>
    {pending !== null && pending > zero && <p>Funds being withdrawn from staking · <Money amount={pending.toString()} quote={quote} rounded /></p>}
    {remaining > zero && <p>
      {pending !== null && pending > zero ? "Still needed after those funds return" : "Additional funds needed now"}
      {" · "}<Money amount={remaining.toString()} quote={quote} rounded />
    </p>}
    {pending === null && gap > zero && <p className="text-muted">Pending withdrawal amounts are unavailable.</p>}
    {coveringWithdrawal?.ready && <p className="text-muted">Enough funds have unlocked in the pool. They need to be returned to the treasury.</p>}
    {coveringWithdrawal && !coveringWithdrawal.ready && unlockDate && <p className="text-muted">Enough funds are expected to unlock around {dateLabel(unlockDate)}.</p>}
    {payoutDate && (!deadline || payoutDate < deadline)
      ? <p>Earliest projected payout · {dateLabel(payoutDate)} if the spend is recorded on-chain, the funds are available in time, and the recipient claims the payout.</p>
      : <p className="text-muted"><strong>Payout date pending.</strong>{awaitingApproval
        ? " The proposal must pass, the spend must be recorded on-chain, and the treasury must have enough funds available to pay."
        : " The spend must be recorded on-chain and the treasury must have enough funds available to pay."}</p>}
    {deadline && <p className="text-muted">Estimated payout deadline · {dateLabel(deadline)}.</p>}
    {(showOperatingTarget || canStartWithdrawal) && <details className="mt-3 border-t border-line pt-2 text-muted">
      <summary className="cursor-pointer">Treasury operations</summary>
      {showOperatingTarget && <p className="mt-1">
        Additional funding to cover this request and keep <Money amount={TREASURY_OPERATING_TARGET} /> in the treasury · <Money amount={requiredWithdrawal.toString()} quote={quote} rounded />
      </p>}
      {canStartWithdrawal && <p className="mt-1">The voting thresholds have been reached. The operations multisig can start a pool withdrawal.</p>}
    </details>}
  </div>;
}

export function ReferendumTreasury({ referendum, track, outlook, call, anchor, content, historicalTiming, conditions, application }: {
  referendum: Referendum; track?: TrackInfo; outlook: ReferendumOutlook; call?: DecodedCall;
  anchor?: string | null; content?: RefContent;
  conditions: ReactNode; application: ReactNode;
  historicalTiming?: { submittedAt: number | null; decidingSince: number | null } | null;
}) {
  const summary = proposalSummary(call?.root, track?.name);
  const { data: treasury } = useTreasury();
  const history = useTreasuryHistory(referendum.index);
  const quote = freshQuote(useVaraPrice());
  const clock = treasury?.clock;
  const events = history.data?.events.filter((event) => !clock || event.block <= clock.block) ?? [];
  const recent = clock ? events.filter((event) => event.kind === "VoteCast" && clock.timestamp - Date.parse(event.timestamp) <= 172_800_000) : [];
  const results = events.filter((event) => ["NestedFailure", "ExecutionFailed", "Executed"].includes(event.kind));
  const approved = events.filter((event) => event.kind === "AssetSpendApproved");
  const markdown = content?.contentMd ?? "";
  const claimedAmount = markdown.match(/^\*\*Requested amount:\*\* ([\d.,]+) VARA[ \t]*$/mi)?.[1]?.replace(/,/g, "");
  const claimedRecipient = markdown.match(/^\*\*Beneficiary:\*\* (\S+)\s*$/m)?.[1];
  const parsed = claimedAmount ? parseVaraAmount(claimedAmount) : null;
  const soleSpend = summary.spends.length === 1 ? summary.spends[0] : null;
  const mismatch = soleSpend && (claimedAmount || claimedRecipient) &&
    ((claimedAmount && (parsed?.ok !== true || parsed.planck.toString() !== soleSpend.amount)) ||
      (claimedRecipient && !sameAccount(claimedRecipient, soleSpend.beneficiary)));
  const verifiedMetadata = !!content?.metadataHash && !!anchor && content.metadataHash.toLowerCase() === anchor.toLowerCase();
  const remark = call?.root.args.find((arg) => arg.name === "remark")?.value;
  const expectedRemark = content?.title && content.contentMd != null
    ? `VaraGov:${blake2AsHex(`${content.title}\n${content.contentMd}`, 256)}`
    : null;
  const remarkMatches = expectedRemark !== null && (remark === expectedRemark ||
    remark === `0x${Array.from(new TextEncoder().encode(expectedRemark), (b) => b.toString(16).padStart(2, "0")).join("")}`);
  const submitted = referendum.submittedAt ?? historicalTiming?.submittedAt;
  const deciding = referendum.decidingSince ?? historicalTiming?.decidingSince ?? null;
  const estimated = (block?: number | null) => block == null ? "Pending" : `#${block.toLocaleString()}${estimatedDate(clock, block) ? ` · ~${dateLabel(estimatedDate(clock, block))}` : ""}`;
  const failed = results.filter((event) => event.kind !== "Executed");
  const withdrawalEvents = events.filter((event) => ["Unbonded", "Withdrawn"].includes(event.kind));
  const movedFromPool = withdrawalEvents.some((event) => event.kind === "Withdrawn");
  const next = nextReferendumStage(referendum, track, outlook);
  const enactment = enactmentBlock(referendum, track,
    referendum.phase === "approved" ? referendum.decidedAt : outlook.approvalBlock);
  const awaitingEnactment = referendum.phase === "approved" && results.length === 0;
  const endedWithoutApproval = referendum.decidedAt !== null && referendum.phase !== "approved";
  const fundingSpend = approved.length === 0 && failed.length === 0 &&
    (referendum.decidedAt === null || (awaitingEnactment && clock && enactment !== null && clock.block < enactment)) &&
    soleSpend && !soleSpend.legacy && !summary.complex && !summary.incomplete && !summary.blockedTreasuryCall ? soleSpend : null;
  const outcomeLabels = { approved: "Approved", rejected: "Rejected", cancelled: "Cancelled", timedOut: "Timed out", killed: "Killed" };
  const timeline: [string, number | null | undefined, boolean][] = [
    ["Submitted", submitted, false],
    ["Voting started", deciding, false],
  ];
  if (deciding !== null && track && referendum.decidedAt === null) {
    timeline.push(["Voting ends (latest)", deciding + track.decisionPeriod, true]);
    if (outlook.approvalBlock !== null) timeline.push([
      referendum.confirmingUntil !== null ? "Confirmation ends" : "Approval estimate if votes hold", outlook.approvalBlock, true,
    ]);
  }
  if (referendum.decidedAt !== null) timeline.push([
    outcomeLabels[referendum.phase as keyof typeof outcomeLabels] ?? "Decision recorded", referendum.decidedAt, false,
  ]);
  if (deciding === null && next?.block != null) timeline.push([next.label, next.block, true]);
  const execution = failed[0] ?? results[0];
  if (execution) timeline.push([failed.length ? "Execution failed" : approved.length ? "Executed · spend created" : "Executed", execution.block, false]);
  else if (enactment !== null) timeline.push(["Execution expected", enactment, true]);
  for (const event of withdrawalEvents) timeline.push([
    event.kind === "Unbonded" ? "Pool withdrawal started" : "Funds returned to the treasury", event.block, false,
  ]);
  if (!movedFromPool && treasury?.pool && withdrawalEvents.some((event) => event.kind === "Unbonded")) {
    const unlocking = treasury.pool.unlocking[0];
    const unlockDate = unlocking && estimatedEraDate(treasury.clock, unlocking.era, treasury.pool);
    if (unlockDate && clock?.msPerBlock) {
      timeline.push(["Pool funds unlock", clock.block + Math.round((unlockDate.getTime() - clock.timestamp) / clock.msPerBlock), !unlocking.ready]);
    }
  }
  for (const spend of approved) {
    timeline.push([`Payout deadline · spend #${spend.spendIndex}`, Number(spend.data[5]), true]);
    const payment = latestSpendPayment(events, spend.spendIndex);
    if (payment?.kind === "Paid") timeline.push([`Paid · spend #${spend.spendIndex}`, payment.block, false]);
  }
  const confirmationEvents = events.filter((event) => ["ConfirmStarted", "ConfirmAborted"].includes(event.kind));
  const interrupted = referendum.phase === "deciding" && confirmationEvents[0]?.kind === "ConfirmAborted" ? confirmationEvents[0] : null;
  for (const event of confirmationEvents) {
    timeline.push([event.kind === "ConfirmStarted" ? "Confirmation started" : "Confirmation stopped", event.block, false]);
  }
  return <>
    {summary.spends.some((spend) => spend.validFrom !== null) && <p role="alert" className="panel border-nay p-4 text-nay">This spend sets a delayed payout date (valid_from). Treasury rules do not allow delayed payouts. Review the call before voting.</p>}
    {interrupted && <p role="status" className="panel border-warn p-4 text-warn">Confirmation stopped on {dateLabel(new Date(interrupted.timestamp))} after a voting threshold was no longer met. Voting continues{deciding !== null && track && clock?.msPerBlock ? ` until ${dateLabel(estimatedDate(clock, deciding + track.decisionPeriod))}` : ""}.</p>}
    {mismatch && <p role="alert" className="panel border-nay p-4 text-nay">The application’s amount or beneficiary differs from the on-chain call. Review the call before voting.</p>}
    <section className="panel p-5 sm:p-6">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h2 className="display text-xl font-semibold">What will execute</h2>
        {summary.kind && <span className="label-serif">{summary.kind}</span>}
      </div>
      {(summary.complex || summary.incomplete) && <div className="mb-3 flex gap-2 rounded-md border border-warn/30 bg-warn/8 p-3 text-sm text-warn">
        <CircleAlert size={16} className="mt-0.5 shrink-0" aria-hidden />
        <div>
          {summary.complex && <p>This proposal wraps other calls or uses a privileged origin. Review each action and its origin.</p>}
          {summary.incomplete && <p>Some call data could not be resolved.</p>}
        </div>
      </div>}
      {summary.kind === "Text proposal" && <p className="text-sm text-muted">Records the proposal on chain without transferring funds.</p>}
      {summary.spends.length > 0 && <div className="mb-3 space-y-3">
        {summary.spends.map((spend, i) => <div key={i} className="grid items-center gap-3 rounded-md border border-line bg-surface-2 p-3 sm:grid-cols-2 sm:p-4">
          <div><p className="label-serif">{spend.legacy ? "Legacy transfer" : "Requested spend"}</p>
            <LedgerAmount amount={spend.amount} quote={quote} className="mt-1 text-2xl" />
          </div>
          <div className="min-w-0"><p className="label-serif">Recipient</p><p className="mt-1 text-sm"><ExplorerAccount address={spend.beneficiary} /></p>
            {spend.validFrom !== null && <p className="mt-1 text-xs text-muted">Payable from {estimated(spend.validFrom)}</p>}
          </div>
        </div>)}
        <QuoteSource quote={quote} />
      </div>}
      <div className="mt-3 text-sm" aria-live="polite">
        {failed.length > 0 ? <div className="text-nay">
          <p>{failed.some((event) => event.kind === "NestedFailure") ? "A nested call failed." : "Execution failed."} {failed.some((event) => event.data.some((reason) => reason.includes("InsufficientPermission"))) && "The call did not have permission to make this spend."}</p>
          {!!failed.flatMap((event) => event.data).length && <details><summary>Technical details</summary>{failed.flatMap((event) => event.data).join(" · ")}</details>}
        </div> : results.some((event) => event.kind === "Executed") ? <p className="inline-flex items-center gap-1.5 text-aye"><BadgeCheck size={16} aria-hidden /> Execution recorded on chain.</p>
          : referendum.phase === "approved" ? <p className="text-muted">{history.isError ? "Execution history unavailable."
            : enactment !== null && clock && clock.block < enactment ? "Approved · awaiting enactment."
            : "Approved · execution result has not been verified."}</p> : null}
      </div>
      {call && <details open={summary.complex || (summary.spends.length === 0 && summary.kind !== "Text proposal") ? true : undefined}
        className="group mt-3 border-t border-line pt-3">
        <summary className="flex cursor-pointer list-none items-center gap-1.5 text-sm font-medium text-muted hover:text-ink [&::-webkit-details-marker]:hidden">
          <ChevronDown size={16} className="group-open:rotate-180" aria-hidden /> Runtime call details
        </summary>
        <div className="mt-3"><CallViewer root={call.root} /></div>
      </details>}
      {summary.kind === "Text proposal" && markdown && <p className="mt-2 text-xs text-muted">
        {remarkMatches || verifiedMetadata ? "Displayed text matches an on-chain hash." : anchor || expectedRemark ? "Displayed text has no verified matching on-chain hash." : "No on-chain text hash available."}
      </p>}
    </section>
    {conditions}
    <section className="panel p-5 sm:p-6">
      <h2 className="display mb-2 text-xl font-semibold">Timeline</h2>
      <dl className="divide-y divide-line">
        {timeline.filter(([, block]) => block != null && Number.isFinite(block))
          .sort((a, b) => (a[1] ?? 0) - (b[1] ?? 0)).map(([label, block, forecast]) => {
          const date = estimatedDate(clock, block);
          return <div key={`${label}:${block}`} className="grid grid-cols-[auto_minmax(0,1fr)] items-baseline gap-x-2 gap-y-1 py-2.5 text-sm sm:grid-cols-[auto_minmax(0,1fr)_auto]">
            <span aria-hidden className={`size-1.5 self-center rounded-full ${forecast ? "bg-accent-ink" : "bg-muted/55"}`} />
            <dt className={forecast ? "font-medium text-accent-ink" : "font-medium"}>{label}</dt>
            <dd className="col-start-2 text-xs text-muted tnum sm:col-start-3 sm:text-right">
              {date ? <>≈ {dateLabel(date)} <span className="whitespace-nowrap">· #{block?.toLocaleString()}</span></> : block != null ? `Block #${block.toLocaleString()}` : "Pending" }
            </dd>
          </div>;
        })}
      </dl>
      {referendum.decidedAt === null && deciding !== null && <p className="mt-2 text-xs text-muted">Confirmation may extend beyond the scheduled deadline. Dates are estimates based on recent block times.</p>}
    </section>
    {(summary.spends.length > 0 || approved.length > 0) && <section id="payout" className="panel scroll-mt-20 p-5 sm:p-6">
      <h2 className="display mb-3 text-xl font-semibold">Funding and payout</h2>
      {fundingSpend && treasury
        ? <Funding item={fundingSpend} treasury={treasury} quote={quote} expectedEnactment={enactment}
          confirming={referendum.phase === "confirming"} awaitingApproval={referendum.decidedAt === null} />
        : approved.length === 0 && <p className="mt-3 rounded-md border border-dashed border-line-strong p-3 text-sm text-muted">
        {failed.length ? "The referendum passed, but execution failed. No spend was created and no payout is available. A new referendum is needed."
          : referendum.phase === "killed" ? "Governance stopped the referendum and its deposits were taken. No payout is available."
          : endedWithoutApproval ? "The referendum ended without approval. No payout is available."
          : referendum.decidedAt === null ? "The treasury can pay only after the proposal passes and the spend is approved on chain."
          : awaitingEnactment && !history.isError && enactment !== null && clock && clock.block < enactment ? "The payout window will appear after the spend is registered."
          : "No linked spend approval has been indexed."}
      </p>}
      {approved.map((event) => {
        const spend = treasury?.spends.find((item) => item.index === event.spendIndex);
        const payment = latestSpendPayment(events, event.spendIndex);
        const paid = payment?.kind === "Paid" ? payment : undefined;
        const voided = payment?.kind === "AssetSpendVoided";
        const validFrom = Number(event.data[4]);
        const expires = Number(event.data[5]);
        const state = payoutState({ spend, block: clock?.block, validFrom, expires, budget: treasury?.budget,
          unlocking: treasury?.pool?.unlocking, paid: !!paid, voided });
        const retry = events.find((item) => item.kind === "PaymentFailed" && item.spendIndex === event.spendIndex);
        const unlock = treasury?.pool?.unlocking.find((item) => !item.ready);
        const unlockDate = unlock && treasury?.pool ? estimatedEraDate(treasury.clock, unlock.era, treasury.pool) : null;
        return <article key={event.spendIndex} className="mt-3 border-t border-line pt-3 text-sm">
          <p>Spend #{event.spendIndex} · {state}</p>
          <p><Money amount={event.data[2]} quote={quote} exact /> · <ExplorerAccount address={event.data[3]} /></p>
          <p className="text-xs text-muted">Payable from {estimated(validFrom)} · Payout deadline {estimated(expires)}</p>
          {state === "Waiting for funds from the pool" && <p>The treasury is waiting for funds from its staking pool.{unlockDate && ` The next withdrawal unlocks around ${dateLabel(unlockDate)}.`}</p>}
          {state === "Funds unlocked · ready to return to treasury" && <p>The pool funds have unlocked. They need to be returned to the treasury before this spend can be paid.</p>}
          {state === "Insufficient liquid funds" && <p>The treasury has {treasury && <Money amount={treasury.budget.liquid} quote={quote} exact />} liquid.</p>}
          {state === "Settlement shortfall" && <p>The finalized balance does not cover commitments and the protected reserve.</p>}
          {state === "Ready for payout" && <p>Funds are available. The recipient can claim the payout before the deadline.</p>}
          {state === "Payout failed · retry available" && <p>Check the payout attempt for details. A retry is available until {dateLabel(estimatedDate(clock, expires))}.</p>}
          {state === "Expired · not paid" && <p>The payout deadline passed. A new referendum is needed to fund this request.</p>}
          {paid && <p className="text-aye">Paid {retry ? "after retry " : ""}on {dateLabel(new Date(paid.timestamp))} · Block #{paid.block.toLocaleString()}</p>}
          {paid?.txHash && <a className="text-accent-ink underline" href={varaExplorerUrl("extrinsic", paid.txHash)} target="_blank" rel="noreferrer">Payout transaction</a>}
          {!voided && !paid && spend && treasury && <PayoutButton spend={spend} snapshot={treasury} />}
        </article>;
      })}
    </section>}
    {application}
    <section className="panel p-4 text-sm">
      <h2 className="label-serif mb-2">Votes in the last 48 hours</h2>
      {recent.map((event, index) =>
        <p key={`${event.block}:${event.ordinal}`}><ExplorerAccount address={event.data[0]} /> · {event.data[1]} · <Money amount={event.data[2]} quote={quote} />
          {event.data[3] && <> · {event.data[3]}×</>} · {dateLabel(new Date(event.timestamp))}
          {recent.slice(0, index).some((newer) => sameAccount(newer.data[0], event.data[0])) && <span className="text-muted"> · Superseded</span>}
        </p>)}
      {recent.length === 0 &&
        <p className="text-muted">{history.isError ? "Vote activity unavailable." : history.isPending ? "Loading vote activity…" : history.data?.trackingSince ? "No votes in the indexed window." : "Voting history has not been indexed yet."}</p>}
      {history.data?.trackingSince && <p className="text-xs text-muted">Indexing coverage starts at block #{history.data.trackingSince.toLocaleString()}.</p>}
    </section>
  </>;
}
