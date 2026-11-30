import { privateHeaders, simulationBot, simulationEnabled } from "@/lib/server/treasury-simulation-auth";
import { simulationEvents } from "@/lib/server/treasury-simulation";

const reply = (data: unknown, status = 200) => Response.json(data, { status, headers: privateHeaders });

export async function GET(request: Request) {
  if (!simulationEnabled()) return reply({ error: "Not found" }, 404);
  if (!simulationBot(request)) return reply({ error: "Bearer token required" }, 401);
  const after = new URL(request.url).searchParams.get("after") ?? "0";
  const cursor = Number(after);
  if (!/^\d+$/.test(after) || !Number.isSafeInteger(cursor)) return reply({ error: "Invalid cursor" }, 400);
  return reply(await simulationEvents(cursor));
}
