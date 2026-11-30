import { Prisma } from "../generated/prisma/client";
import { INITIAL_RUN, STEPS, simulationEvent, type SimulationRun } from "../simulation/fixtures";

const PAGE_SIZE = 50;
const MEMORY_HISTORY_LIMIT = 1_000;
type Action = "next" | "reset";
type MemoryFrame = ReturnType<typeof simulationEvent>;
type MemorySimulation = { state: SimulationRun; frames: MemoryFrame[] };

// The state and event routes must share one store within the preview process.
const processScope = globalThis as typeof globalThis & { treasurySimulation?: MemorySimulation };

function memorySimulation() {
  return processScope.treasurySimulation ??= { state: INITIAL_RUN, frames: [] };
}

function serialize(row: { revision: number; run: number; step: number; startedAt: Date }): SimulationRun {
  const { revision, run, step, startedAt } = row;
  return { revision, run, step, startedAt: startedAt.toISOString() };
}

function nextState(current: SimulationRun, revision: number, action: Action, nextRevision: number, nextRun: number) {
  if (current.revision !== revision || (action === "next" && (current.run === 0 || current.step >= STEPS.length - 1))) return null;
  return {
    revision: nextRevision,
    run: action === "reset" ? nextRun : current.run,
    startedAt: action === "reset" ? new Date().toISOString() : current.startedAt,
    step: action === "reset" ? 0 : current.step + 1,
  };
}

export async function readSimulation() {
  if (!process.env.DATABASE_URL) return memorySimulation().state;

  const { prisma } = await import("./db");
  const row = await prisma.treasurySimulationRevision.findFirst({
    orderBy: { revision: "desc" },
    select: { revision: true, run: true, step: true, startedAt: true },
  });
  return row ? serialize(row) : INITIAL_RUN;
}

export async function changeSimulation(revision: number, action: Action) {
  if (!process.env.DATABASE_URL) {
    const store = memorySimulation();
    // A time-based revision lets a bot keep its cursor through ordinary web restarts.
    const nextRevision = Math.max(Date.now() * 1_000, store.state.revision + 1);
    const state = nextState(store.state, revision, action, nextRevision, nextRevision);
    if (!state) return null;
    store.frames.push(simulationEvent(state));
    if (store.frames.length > MEMORY_HISTORY_LIMIT) store.frames.shift();
    store.state = state;
    return state;
  }

  const current = await readSimulation();
  const state = nextState(current, revision, action, revision + 1, current.run + 1);
  if (!state) return null;
  try {
    const { prisma } = await import("./db");
    await prisma.treasurySimulationRevision.create({
      data: { ...state, startedAt: new Date(state.startedAt), payload: simulationEvent(state) },
    });
    return state;
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") return null;
    throw error;
  }
}

function eventPage<T>(rows: { revision: number; payload: T }[], after: number) {
  const page = rows.slice(0, PAGE_SIZE);
  return {
    version: 1,
    frames: page.map((row) => row.payload),
    nextCursor: page.at(-1)?.revision ?? after,
    hasMore: rows.length > PAGE_SIZE,
  };
}

export async function simulationEvents(after: number) {
  if (!process.env.DATABASE_URL) {
    const frames = memorySimulation().frames.filter((frame) => frame.revision > after).slice(0, PAGE_SIZE + 1);
    return eventPage(frames.map((frame) => ({ revision: frame.revision, payload: frame })), after);
  }

  if (after > 2_147_483_647) return eventPage([], after);
  const { prisma } = await import("./db");
  const rows = await prisma.treasurySimulationRevision.findMany({
    where: { revision: { gt: after } }, orderBy: { revision: "asc" }, take: PAGE_SIZE + 1,
    select: { revision: true, payload: true },
  });
  return eventPage(rows, after);
}
