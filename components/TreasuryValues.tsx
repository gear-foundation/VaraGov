"use client";

import BigNumber from "bignumber.js";
import { useQuery } from "@tanstack/react-query";
import { formatVara, DECIMALS } from "@/lib/chain/format";
import { useTreasurySimulation } from "./TreasurySimulation";
import { IdentityName } from "./IdentityName";

export type Quote = { usd: number; updatedAt: number; simulation?: boolean; source?: "dev-preview" };
export function useVaraPrice() {
  const simulation = useTreasurySimulation();
  const live = useQuery({
    enabled: !simulation,
    queryKey: ["vara-usd"],
    queryFn: async (): Promise<Quote> => {
      const response = await fetch("/api/vara-price");
      if (!response.ok) throw new Error("VARA/USD quote unavailable");
      return response.json();
    },
    staleTime: 120_000,
    refetchInterval: 120_000,
  });
  return simulation ? simulation.quote : live.data;
}
export function freshQuote(quote: Quote | undefined) {
  return quote && (quote.simulation || quote.source === "dev-preview" || Date.now() - quote.updatedAt <= 600_000) ? quote : undefined;
}
export function amountUsd(amount: string, quote: Quote) {
  return new BigNumber(amount).shiftedBy(-DECIMALS).times(quote.usd);
}
function quoteLabel(quote: Quote) {
  if (quote.source === "dev-preview") return `Test rate · 1 VARA = $${quote.usd}`;
  return quote.simulation
    ? `Demo rate · 1 VARA = $${quote.usd}`
    : `CoinGecko · 1 VARA = $${quote.usd} · ${new Date(quote.updatedAt).toLocaleString()}`;
}
export function Money({ amount, quote }: { amount: string; quote?: Quote }) {
  return <span className="tnum" title={quote ? quoteLabel(quote) : undefined}>
    {formatVara(amount, { compact: false })} VARA{quote && ` (≈ $${amountUsd(amount, quote).toFormat(2)})`}
  </span>;
}
export function QuoteSource({ quote }: { quote?: Quote }) {
  return <p className="text-xs text-muted">{quote
    ? quoteLabel(quote)
    : "USD quote unavailable. VARA amounts remain available."}</p>;
}
export function ExplorerAccount({ address }: { address: string }) {
  const simulation = useTreasurySimulation();
  if (simulation) return <IdentityName address={address} />;
  return <a className="text-accent-ink underline decoration-accent/40 underline-offset-2" href={`https://vara.subscan.io/account/${encodeURIComponent(address)}`} target="_blank" rel="noreferrer"><IdentityName address={address} /></a>;
}

export function LedgerAmount({ amount, quote, className = "" }: { amount: string; quote?: Quote; className?: string }) {
  return <span className={`block min-w-0 tnum ${className}`}>
    <span className="block text-ink"><span className="display font-semibold">{formatVara(amount, { compact: false })}</span>{" "}
      <span className="text-[0.64em] font-semibold tracking-wide text-muted">VARA</span></span>
    {quote && <span className="mt-0.5 block text-xs font-normal text-muted">≈ ${amountUsd(amount, quote).toFormat(2)}</span>}
  </span>;
}
