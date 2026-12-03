"use client";

import Link from "next/link";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createContext, useContext, useId, useMemo, useState, type ReactNode } from "react";
import { simulationFrame, type SimulationRun } from "@/lib/simulation/fixtures";
import { nextSimulationSteps, stageAt, STEPS } from "@/lib/simulation/stages";
import { DEMO_REF } from "@/lib/simulation/config";

const key = ["treasury-simulation"] as const;
const stateUrl = "/api/simulation/state";
const previewGroups = ["Referendum", "Payout", "Dashboard"] as const;
type SimulationView = {
  frame: ReturnType<typeof simulationFrame> | undefined;
  quote: { usd: number; updatedAt: number; simulation: true } | undefined;
  isError: boolean;
  isPending: boolean;
  refetch: () => void;
};
const SimulationContext = createContext<SimulationView | null>(null);

export function useTreasurySimulation() {
  return useContext(SimulationContext);
}

export function TreasurySimulation({ children }: { children: ReactNode }) {
  const queryClient = useQueryClient();
  const [previewStep, setPreviewStep] = useState<number | null>(null);
  const [nextChoice, setNextChoice] = useState<number | null>(null);
  const [showStatusHelp, setShowStatusHelp] = useState(false);
  const previewId = useId();
  const statusHelpId = useId();
  const transitionId = useId();
  const shared = useQuery({
    queryKey: key,
    queryFn: async (): Promise<SimulationRun> => {
      const response = await fetch(stateUrl);
      if (!response.ok) throw new Error("Shared simulation is unavailable.");
      return response.json();
    },
    refetchInterval: 8_000,
  });
  const run = shared.data;
  const nextSteps = run ? nextSimulationSteps(run.step) : [];
  const selectedTransition = nextChoice !== null && nextSteps.includes(nextChoice) ? nextChoice : nextSteps[0];
  const frame = useMemo(() => run && simulationFrame({ ...run, step: previewStep ?? run.step }), [run, previewStep]);
  const change = useMutation({
    mutationFn: async (action: "next" | "reset"): Promise<SimulationRun> => {
      const response = await fetch(stateUrl, {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Treasury-Simulation": "1" },
        body: JSON.stringify({ action, revision: run?.revision, step: action === "next" ? selectedTransition : undefined }),
      });
      if (response.status === 409) throw new Error("Someone advanced the shared run. Review the current step and try again.");
      if (!response.ok) throw new Error("Could not update the simulation.");
      return response.json();
    },
    onMutate: () => queryClient.cancelQueries({ queryKey: key }),
    onSuccess: (next) => {
      queryClient.setQueryData(key, next);
      setPreviewStep(null);
      setNextChoice(null);
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: key }),
  });
  const refetch = () => void shared.refetch();
  const quote = frame?.quoteUsd ? { usd: frame.quoteUsd, updatedAt: shared.dataUpdatedAt, simulation: true as const } : undefined;

  return <SimulationContext.Provider value={{ frame, quote, isError: shared.isError, isPending: shared.isPending, refetch }}>
    <section className="panel mb-6 space-y-3 border-accent/40 bg-accent-soft/20 p-4" aria-label="Treasury simulation controls">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="label-serif text-accent-ink">Treasury simulation</h2>
        <nav className="flex gap-4 text-sm">
          <Link className="text-accent-ink underline underline-offset-4" href="/treasury">Treasury</Link>
          <Link className="text-accent-ink underline underline-offset-4" href={`/referenda/${DEMO_REF}`}>Demo referendum</Link>
        </nav>
      </div>
      <p className="text-xs text-muted">Demo data and times. The standard run uses shortened periods. The $1,000 preview uses the example track timings from the stand review.</p>
      {run && <>
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm">
          <label htmlFor={previewId}>Preview screen</label>
          <button type="button" className="btn btn-ghost size-8 !rounded-full !p-0 text-accent-ink"
            lang="ru" aria-label="Что означают статусы" aria-expanded={showStatusHelp} aria-controls={statusHelpId}
            onClick={() => setShowStatusHelp((visible) => !visible)}>?</button>
          <select id={previewId} className="input w-full max-w-sm" value={previewStep ?? ""} onChange={(event) => {
            change.reset();
            setPreviewStep(event.target.value === "" ? null : Number(event.target.value));
          }}>
            <option value="">Follow shared run</option>
            {previewGroups.map((group) => <optgroup key={group} label={group}>
              {STEPS.map((_, index) => {
                const stage = stageAt(index);
                return (stage.group ?? "Referendum") === group
                  ? <option value={index} key={stage.id}>{stage.label}</option> : null;
              })}
            </optgroup>)}
          </select>
        </div>
        <div id={statusHelpId} hidden={!showStatusHelp} lang="ru" className="panel p-4 text-sm">
          <h3 className="font-semibold">Что означают статусы</h3>
          <dl className="mt-2 divide-y divide-line">
            {STEPS.map((step) => <div key={step.label} className="grid gap-x-4 gap-y-1 py-2 sm:grid-cols-[minmax(0,14rem)_1fr]">
              <dt lang="en" className="font-medium">{step.label}</dt>
              <dd className="text-muted">{step.descriptionRu}</dd>
            </div>)}
          </dl>
        </div>
        {run.run > 0 && nextSteps.length > 1 && <div className="flex flex-wrap items-center gap-2 text-sm">
          <label htmlFor={transitionId}>Next transition</label>
          <select id={transitionId} className="input w-full max-w-sm" disabled={change.isPending}
            value={selectedTransition} onChange={(event) => setNextChoice(Number(event.target.value))}>
            {nextSteps.map((step) => <option key={step} value={step}>{stageAt(step).label}</option>)}
          </select>
        </div>}
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" className="btn btn-primary" disabled={change.isPending || run.run === 0 || selectedTransition === undefined}
            onClick={() => change.mutate("next")}>Next step</button>
          <button type="button" className="btn btn-soft" disabled={change.isPending}
            onClick={() => change.mutate("reset")}>{run.run > 0 ? "Restart run" : "Start run"}</button>
          <span className="text-sm text-muted" role="status">Shared · {stageAt(run.step).label}</span>
        </div>
        <p className="text-xs text-muted">Preview changes this browser only. Next step applies the selected transition to the shared run.</p>
      </>}
      {shared.isError && <p className="text-sm text-nay" role="alert">Shared simulation unavailable. <button className="underline" onClick={refetch}>Retry</button></p>}
      {change.error && <p className="text-sm text-nay" role="alert">{change.error.message}</p>}
    </section>
    {children}
  </SimulationContext.Provider>;
}
