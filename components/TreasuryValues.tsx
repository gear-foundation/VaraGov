"use client";

import BigNumber from "bignumber.js";
import { useQuery } from "@tanstack/react-query";
import { varaExplorerUrl } from "@/lib/chain/explorer";
import { formatVara, DECIMALS } from "@/lib/chain/format";
import { IdentityName } from "./IdentityName";

export type Quote = { usd: number; updatedAt: number };
export function useVaraPrice() {
  return useQuery({
    queryKey: ["vara-usd"],
    queryFn: async (): Promise<Quote> => {
      const response = await fetch("/api/vara-price");
      if (!response.ok) throw new Error("VARA/USD quote unavailable");
      return response.json();
    },
    staleTime: 120_000,
    refetchInterval: 120_000,
  }).data;
}
export function freshQuote(quote: Quote | undefined) {
  return quote && Date.now() - quote.updatedAt <= 600_000 ? quote : undefined;
}
export function amountUsd(amount: string, quote: Quote) {
  return new BigNumber(amount).shiftedBy(-DECIMALS).times(quote.usd);
}
function formatTreasuryVara(amount: string, exact?: boolean) {
  return exact ? new BigNumber(amount).shiftedBy(-DECIMALS).toFormat() : formatVara(amount, { compact: false });
}
export function Money({ amount, quote, exact, rounded }: { amount: string; quote?: Quote; exact?: boolean; rounded?: boolean }) {
  const value = rounded ? new BigNumber(amount).shiftedBy(-DECIMALS).decimalPlaces(2).toFormat() : formatTreasuryVara(amount, exact);
  return <span className="tnum" title={quote ? `CoinGecko · 1 VARA = $${quote.usd} · ${new Date(quote.updatedAt).toLocaleString()}` : undefined}>
    {value} VARA{quote && ` (≈ $${amountUsd(amount, quote).toFormat(2)})`}
  </span>;
}
export function QuoteSource({ quote }: { quote?: Quote }) {
  return <p className="text-xs text-muted">{quote
    ? `CoinGecko · 1 VARA = $${quote.usd} · ${new Date(quote.updatedAt).toLocaleString()}`
    : "USD quote unavailable. VARA amounts remain available."}</p>;
}
export function ExplorerAccount({ address }: { address: string }) {
  return <a className="text-accent-ink underline decoration-accent/40 underline-offset-2" href={varaExplorerUrl("account", address)} target="_blank" rel="noreferrer"><IdentityName address={address} /></a>;
}

export function LedgerAmount({ amount, quote, exact, className = "" }: { amount: string; quote?: Quote; exact?: boolean; className?: string }) {
  return <span className={`block min-w-0 tnum ${className}`}>
    <span className="block wrap-anywhere text-ink"><span className="display font-semibold">{formatTreasuryVara(amount, exact)}</span>{" "}
      <span className="text-[0.64em] font-semibold tracking-wide text-muted">VARA</span></span>
    {quote && <span className="mt-0.5 block text-xs font-normal text-muted">≈ ${amountUsd(amount, quote).toFormat(2)}</span>}
  </span>;
}
