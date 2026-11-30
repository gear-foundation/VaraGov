import assert from "node:assert/strict";
import { test } from "node:test";
import { INITIAL_RUN, STEPS, simulationEvent, simulationFrame } from "../lib/simulation/fixtures";
import { enactmentBlock } from "../lib/chain/referendum-timing";

test("simulation publishes ordered transitions with the same spend as the rendered treasury", () => {
  const events = STEPS.map((_, step) => simulationEvent({ ...INITIAL_RUN, revision: step + 1, run: 1, step }));
  assert.deepEqual(events.map((frame) => frame.events.map((event) => event.kind)), [
    ["Submitted"], ["DecisionStarted"], ["ConfirmStarted"], ["Confirmed"],
    ["Executed", "AssetSpendApproved", "Unbonded"], ["Withdrawn"], ["PaymentFailed"], ["Paid"],
  ]);
  assert.ok(events.every((frame, i) => i === 0 || frame.clock.block > events[i - 1].clock.block));

  const enacted = events[4].treasury.spends[0];
  const approval = events[4].events.find((event) => event.kind === "AssetSpendApproved");
  assert.ok(approval);
  assert.equal(approval.spendIndex, enacted.index);
  assert.equal(approval.data[2], enacted.amount);
  assert.equal(approval.data[3], enacted.beneficiary);
  const approved = simulationFrame({ ...INITIAL_RUN, step: 3 });
  assert.equal(enactmentBlock(approved.referendum, approved.track, approved.referendum.decidedAt), enacted.validFrom);
  assert.equal(events[6].treasury.spends[0].status, "failed");
  assert.equal(events[7].treasury.spends[0].status, "attempted");
  assert.equal(events[7].treasury.obligations, "0");
});

test("the simulation state and event feed share an ordered log without a database", async () => {
  const databaseUrl = process.env.DATABASE_URL;
  delete process.env.DATABASE_URL;
  try {
    const { changeSimulation, readSimulation, simulationEvents } = await import("../lib/server/treasury-simulation");
    const initial = await readSimulation();
    assert.equal(initial.revision, 0);
    const [started, duplicate] = await Promise.all([
      changeSimulation(initial.revision, "reset"),
      changeSimulation(initial.revision, "reset"),
    ]);
    assert.ok(started);
    assert.equal(duplicate, null);
    assert.ok(started.revision > 2_147_483_647);
    const advanced = await changeSimulation(started.revision, "next");
    assert.ok(advanced);
    assert.equal(advanced.step, 1);
    assert.deepEqual(await readSimulation(), advanced);
    const page = await simulationEvents(started.revision);
    assert.equal(page.frames.length, 1);
    assert.equal(page.nextCursor, advanced.revision);
    assert.equal((await simulationEvents(page.nextCursor)).frames.length, 0);
  } finally {
    if (databaseUrl !== undefined) process.env.DATABASE_URL = databaseUrl;
  }
});

test("the simulation entry points return a redirect Next.js can resolve after login", async () => {
  const { NextRequest } = await import("next/server");
  const { proxy } = await import("../proxy");
  const previous = {
    TREASURY_SIMULATION: process.env.TREASURY_SIMULATION,
    TREASURY_SIMULATION_PASSWORD: process.env.TREASURY_SIMULATION_PASSWORD,
  };
  process.env.TREASURY_SIMULATION = "1";
  process.env.TREASURY_SIMULATION_PASSWORD = "test-password";

  try {
    const headers = { Authorization: `Basic ${Buffer.from("preview:test-password").toString("base64")}` };
    for (const path of ["/", "/referenda"]) {
      const request = new NextRequest(`https://preview.example${path}`, { headers });
      const response = proxy(request);
      assert.equal(response.status, 307);
      assert.equal(response.headers.get("Location"), "https://preview.example/treasury");
    }
  } finally {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
});
