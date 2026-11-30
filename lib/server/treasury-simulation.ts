import { Prisma } from "../generated/prisma/client";
import { INITIAL_RUN, STEPS, simulationEvent, type SimulationRun } from "../simulation/fixtures";
import { prisma } from "./db";

function serialize(row: { revision: number; run: number; step: number; startedAt: Date }): SimulationRun {
  const { revision, run, step, startedAt } = row;
  return { revision, run, step, startedAt: startedAt.toISOString() };
}

export async function readSimulation() {
  const row = await prisma.treasurySimulationRevision.findFirst({ orderBy: { revision: "desc" } });
  return row ? serialize(row) : INITIAL_RUN;
}

export async function changeSimulation(revision: number, action: "next" | "reset") {
  const current = await readSimulation();
  if (current.revision !== revision || (action === "next" && (current.run === 0 || current.step >= STEPS.length - 1))) return null;
  const restarting = action === "reset";
  const next = {
    revision: revision + 1,
    run: restarting ? current.run + 1 : current.run,
    startedAt: restarting ? new Date() : new Date(current.startedAt),
    step: restarting ? 0 : current.step + 1,
  };
  const state = serialize(next);
  try {
    await prisma.treasurySimulationRevision.create({
      data: { ...next, payload: simulationEvent(state) },
    });
    return state;
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") return null;
    throw error;
  }
}

export async function simulationEvents(after: number) {
  const rows = await prisma.treasurySimulationRevision.findMany({
    where: { revision: { gt: after } }, orderBy: { revision: "asc" }, take: 51, select: { revision: true, payload: true },
  });
  return {
    version: 1,
    frames: rows.slice(0, 50).map((row) => row.payload),
    nextCursor: rows[Math.min(rows.length, 50) - 1]?.revision ?? after,
    hasMore: rows.length > 50,
  };
}
