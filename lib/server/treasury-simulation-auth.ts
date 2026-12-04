import { createHash, timingSafeEqual } from "node:crypto";

export function simulationEnabled() {
  return process.env.TREASURY_SIMULATION === "1";
}

function matches(actual: string | null, expected: string) {
  if (!actual) return false;
  const digest = (value: string) => createHash("sha256").update(value).digest();
  return timingSafeEqual(digest(actual), digest(expected));
}

export function previewUser(request: Request) {
  const password = process.env.TREASURY_SIMULATION_PASSWORD;
  return !!password && matches(request.headers.get("authorization"),
    `Basic ${Buffer.from(`preview:${password}`).toString("base64")}`);
}

export function simulationUser(request: Request) {
  return simulationEnabled() && previewUser(request);
}

export function simulationBot(request: Request) {
  const token = process.env.TREASURY_SIMULATION_BOT_TOKEN;
  return simulationEnabled() && !!token && matches(request.headers.get("authorization"), `Bearer ${token}`);
}

export const privateHeaders = { "Cache-Control": "private, no-store", "X-Robots-Tag": "noindex, nofollow" };
