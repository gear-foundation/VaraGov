import { privateHeaders, simulationEnabled, simulationUser } from "@/lib/server/treasury-simulation-auth";
import { changeSimulation, readSimulation } from "@/lib/server/treasury-simulation";

const reply = (data: unknown, status = 200) => Response.json(data, { status, headers: privateHeaders });

export async function GET(request: Request) {
  if (!simulationEnabled()) return reply({ error: "Not found" }, 404);
  if (!simulationUser(request)) return reply({ error: "Sign-in required" }, 401);
  return reply(await readSimulation());
}

export async function POST(request: Request) {
  if (!simulationEnabled()) return reply({ error: "Not found" }, 404);
  if (!simulationUser(request)) return reply({ error: "Sign-in required" }, 401);
  if (request.headers.get("x-treasury-simulation") !== "1" ||
      request.headers.get("content-type")?.split(";")[0] !== "application/json") {
    return reply({ error: "Invalid simulation request" }, 400);
  }
  const input = await request.json().catch(() => null);
  if (!input || !Number.isSafeInteger(input.revision) || input.revision < 0 ||
      !["next", "reset"].includes(input.action) ||
      (input.step !== undefined && (input.action !== "next" || !Number.isSafeInteger(input.step) || input.step < 0))) {
    return reply({ error: "Invalid action or revision" }, 400);
  }
  const next = await changeSimulation(input.revision, input.action, input.step);
  return next ? reply(next) : reply({ error: "The shared run has moved. Try again after refreshing." }, 409);
}
