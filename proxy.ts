import { NextResponse, type NextRequest } from "next/server";
import { devPreviewEnabled } from "./lib/server/rpc-config";
import { DEMO_REF } from "./lib/simulation/config";
import { previewUser, privateHeaders, simulationEnabled } from "./lib/server/treasury-simulation-auth";

export function proxy(request: NextRequest) {
  const simulation = simulationEnabled();
  if (!simulation && !devPreviewEnabled()) return NextResponse.next();
  const path = request.nextUrl.pathname;
  // Machine authentication and method handling live in the event-feed route.
  if (simulation && path === "/api/simulation/events") return NextResponse.next();
  if (!previewUser(request)) {
    return new NextResponse("VaraGov preview sign-in required", {
      status: 401, headers: { ...privateHeaders, "WWW-Authenticate": 'Basic realm="VaraGov Treasury Simulation"' },
    });
  }
  if (!simulation) return NextResponse.next({ headers: privateHeaders });
  if (path === "/_next/image") return NextResponse.next({ headers: privateHeaders });
  if (path === "/" || path === "/referenda") {
    return NextResponse.redirect(new URL("/treasury", request.url), { headers: privateHeaders });
  }
  if (path !== "/treasury" && path !== `/referenda/${DEMO_REF}` && path !== "/api/simulation/state") {
    return new NextResponse("Not found", { status: 404, headers: privateHeaders });
  }
  return NextResponse.next({ headers: privateHeaders });
}

export const config = {
  // The image optimizer reads these public assets without forwarding preview credentials.
  matcher: ["/((?!_next/static/|favicon.ico$|icons/|brand/varagov-wordmark-light\\.jpg$|brand/varagov-wordmark-dark\\.png$).*)"],
};
