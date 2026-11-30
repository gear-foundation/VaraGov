"use client";

import { useQuery } from "@tanstack/react-query";
import { useTreasurySimulation } from "@/components/TreasurySimulation";
import type { TreasurySnapshot } from "../server/treasury";
import type { TreasuryEventDto } from "../server/treasury-events";

async function read<T>(url: string): Promise<T> {
  const response = await fetch(url);
  if (!response.ok) throw new Error("Treasury data unavailable");
  return response.json();
}

export function useTreasury(enabled = true) {
  const simulation = useTreasurySimulation();
  const query = useQuery({
    queryKey: ["treasury"], queryFn: () => read<TreasurySnapshot>("/api/treasury"),
    enabled: !simulation && enabled, refetchInterval: 12_000, staleTime: 6_000,
  });
  return simulation ? { ...simulation, data: simulation.frame?.treasury } : query;
}
export function useTreasuryHistory(index?: number) {
  const simulation = useTreasurySimulation();
  const query = useQuery({
    queryKey: ["treasury-history", index],
    queryFn: () => read<{ events: TreasuryEventDto[]; deposits: TreasuryEventDto[]; trackingSince: number | null; indexedThrough: number | null; rewards: { total: string; month: string; latest: string | null } | null }>(
      index === undefined ? "/api/treasury/history" : `/api/treasury/history?ref=${index}`,
    ),
    enabled: !simulation,
    refetchInterval: 20_000,
  });
  if (!simulation) return query;
  const history = simulation.frame?.history;
  const data = history && index !== undefined
    ? { ...history, events: history.events.filter((event) => event.refIndex === index) }
    : history;
  return { ...simulation, data };
}

export function useTreasuryFees(enabled: boolean) {
  const simulation = useTreasurySimulation();
  const query = useQuery({
    queryKey: ["treasury-history", "fees"],
    queryFn: () => read<{ fees: TreasuryEventDto[] }>("/api/treasury/history?inflows=fees"),
    enabled: !simulation && enabled,
    refetchInterval: 20_000,
  });
  return simulation ? { ...simulation, data: simulation.frame && { fees: simulation.frame.fees } } : query;
}
