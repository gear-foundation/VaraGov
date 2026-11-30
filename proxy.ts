import { NextResponse, type NextRequest } from "next/server";
import { DEMO_REF } from "./lib/simulation/config";
import { privateHeaders, simulationEnabled, simulationUser } from "./lib/server/treasury-simulation-auth";

export function proxy(request: NextRequest) {
  if (!simulationEnabled()) return NextResponse.next();
  const path = request.nextUrl.pathname;
  // Machine authentication and method handling live in the event-feed route.
  if (path === "/api/simulation/events") return NextResponse.next();
  if (!simulationUser(request)) {
    return new NextResponse("Treasury simulation sign-in required", {
      status: 401, headers: { ...privateHeaders, "WWW-Authenticate": 'Basic realm="VaraGov Treasury Simulation"' },
    });
  }
  if (path === "/" || path === "/referenda") {
    return NextResponse.redirect(new URL("/treasury", request.url), { headers: privateHeaders });
  }
  if (path !== "/treasury" && path !== `/referenda/${DEMO_REF}` && path !== "/api/simulation/state") {
    return new NextResponse("Not found", { status: 404, headers: privateHeaders });
  }
  return NextResponse.next({ headers: privateHeaders });
}

export const config = {
  matcher: ["/((?!_next/static/|favicon.ico$|icons/).*)"],
};
