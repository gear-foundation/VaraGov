import assert from "node:assert/strict";
import { test } from "node:test";
import { INITIAL_RUN, simulationEvent, simulationFrame } from "../lib/simulation/fixtures";
import { nextSimulationSteps, STEPS, stepIndex } from "../lib/simulation/stages";
import { proposalSummary, requiredSupport, SPEND_TRACK_NAMES, TREASURY_OPERATING_TARGET } from "../lib/chain/treasury";
import { referendumOutlook } from "../lib/chain/referendum-outlook";
import { canClaim, payoutState } from "../lib/chain/treasury-spend";
import { enactmentBlock } from "../lib/chain/referendum-timing";

test("simulation publishes ordered transitions with the same spend as the rendered treasury", () => {
  const path = ["submitted", "voting", "confirming", "unbondStarted", "approved", "unlocking", "ready", "failed", "paidRetry"] as const;
  const events = path.map((id, index) => simulationEvent({ ...INITIAL_RUN, revision: index + 1, run: 1, step: stepIndex(id) }));
  assert.deepEqual(events.map((frame) => frame.events.map((event) => event.kind)), [
    ["Submitted"], ["DecisionStarted"], ["ConfirmStarted"], ["Unbonded"], ["Confirmed"],
    ["Executed", "AssetSpendApproved"], ["Withdrawn"], ["PaymentFailed"], ["Paid"],
  ]);
  assert.ok(events.every((frame, i) => i === 0 || frame.clock.block > events[i - 1].clock.block));

  const enacted = events[5].treasury.spends[0];
  const approval = events[5].events.find((event) => event.kind === "AssetSpendApproved");
  assert.ok(approval);
  assert.equal(approval.spendIndex, enacted.index);
  assert.equal(approval.data[2], enacted.amount);
  assert.equal(approval.data[3], enacted.beneficiary);
  const approved = simulationFrame({ ...INITIAL_RUN, step: 3 });
  assert.equal(enactmentBlock(approved.referendum, approved.track, approved.referendum.decidedAt), enacted.validFrom);
  assert.equal(events[7].treasury.spends[0].status, "failed");
  assert.equal(events[8].treasury.spends[0].status, "attempted");
  assert.equal(events[8].treasury.obligations, "0");
  assert.equal(events[8].treasury.free, TREASURY_OPERATING_TARGET);
  const expectedWithdrawal = BigInt(enacted.amount) + BigInt(TREASURY_OPERATING_TARGET) - BigInt(events[2].treasury.free);
  assert.equal(events[3].events[0].data[2], expectedWithdrawal.toString());
  assert.ok(events[3].clock.block < events[4].clock.block);
  assert.equal(events[3].treasury.pool?.unlocking[0].amount, expectedWithdrawal.toString());
});

test("the demo provides values for every treasury track and keeps Root uncapped", () => {
  const { treasury, referendum, track } = simulationFrame(INITIAL_RUN);
  assert.deepEqual(Object.keys(treasury.limits ?? {}), SPEND_TRACK_NAMES);
  assert.deepEqual(Object.keys(treasury.support), [...SPEND_TRACK_NAMES, "root"]);
  assert.ok(referendum.snapshot);
  assert.equal(treasury.support[track.name], requiredSupport(track, referendum.snapshot.activeIssuance));
});

test("all shared branches advance the block and the preview shows each referendum outcome", () => {
  const phaseCases = new Set(STEPS.map((stage) => stage.phase));
  assert.deepEqual([...phaseCases].sort(), [
    "approved", "cancelled", "confirming", "deciding", "killed", "preparing", "queueing", "rejected", "timedOut",
  ]);
  for (const [step, stage] of STEPS.entries()) {
    const { treasury, referendum, votes, tally, history } = simulationFrame({ ...INITIAL_RUN, step });
    const capital = votes.reduce((sum, vote) => sum + BigInt(vote.aye ?? 0), BigInt(0));
    const weighted = votes.reduce((sum, vote) => sum + BigInt(vote.aye ?? 0) * BigInt(vote.conviction ?? 0), BigInt(0));
    assert.equal(capital.toString(), tally.support, stage.id);
    assert.equal(weighted.toString(), tally.ayes, stage.id);
    assert.ok(history.events.every((event) => event.block <= treasury.clock.block), stage.id);
    assert.equal(referendum.phase, stage.phase);
    assert.equal(referendum.decidedAt === null, ["preparing", "queueing", "deciding", "confirming"].includes(stage.phase));
    for (const next of nextSimulationSteps(step)) {
      assert.ok(STEPS[next].offset > stage.offset, stage.id);
    }
  }

  const get = (id: Parameters<typeof stepIndex>[0]) => simulationFrame({ ...INITIAL_RUN, step: stepIndex(id) });
  assert.equal(referendumOutlook(get("confirmationLost").referendum).state, "below");
  assert.equal(referendumOutlook(get("confirming").referendum).state, "confirming");
  const expired = get("expired");
  assert.equal(expired.treasury.clock.block, expired.treasury.spends[0].expireAt);
  assert.equal(canClaim(expired.treasury.spends[0], expired.treasury.clock.block), false);
  assert.equal(expired.treasury.obligations, "0");
  assert.equal(get("withdrawable").treasury.pool?.unlocking[0].ready, true);
  assert.equal(get("voided").treasury.spends.length, 0);
  assert.ok(get("voided").history.events.some((event) => event.kind === "AssetSpendVoided"));
  assert.ok(get("delayed").treasury.spends[0].validFrom > get("delayed").treasury.clock.block);
  const mixed = get("mixed");
  assert.equal(mixed.treasury.spends.length, 3);
  assert.equal(mixed.history.deposits.length, 9);
  assert.equal(mixed.fees.length, 14);
  assert.equal(get("feesOnly").history.deposits.length, 0);
  assert.ok(get("feesOnly").fees.length);
  assert.equal(get("unconfigured").history.indexedThrough, null);
  assert.equal(get("poolUnavailable").treasury.poolUnavailable, true);
});

test("the demo uses the first staking tranche and infrastructure estimate", () => {
  const start = simulationFrame(INITIAL_RUN);
  const unlocking = simulationFrame({ ...INITIAL_RUN, step: stepIndex("unlocking") });
  assert.equal(start.quoteUsd, 0.0004);
  assert.equal(start.treasury.pool?.balance, "50000000000000000000");
  assert.deepEqual(start.treasury.infrastructure, { usd: 18_000, due: "2027-09-30" });
  assert.ok(start.treasury.pool && unlocking.treasury.pool);
  assert.equal(
    BigInt(unlocking.treasury.pool.balance) + BigInt(unlocking.treasury.pool.unlocking[0].amount ?? 0),
    BigInt(start.treasury.pool.balance),
  );
});

test("the reviewed grant uses Medium Spender and a rejected grant cannot meet both thresholds", () => {
  const large = simulationFrame({ ...INITIAL_RUN, step: stepIndex("grant1000") });
  assert.equal(large.track.name, "medium_spender");
  const requested = proposalSummary(large.call?.root).spends[0];
  assert.equal(requested.amount, "2500000000000000000");
  assert.equal(large.treasury.support.medium_spender, "10170000000000000000");
  assert.equal(Number(BigInt(requested.amount) / BigInt(10 ** 12)) * (large.quoteUsd ?? 0), 1000);

  const rejected = simulationFrame({ ...INITIAL_RUN, step: stepIndex("rejected") });
  assert.ok(BigInt(rejected.tally.ayes) < BigInt(rejected.tally.nays));
});

test("payout status distinguishes unlocked funds, a delayed window and an expired spend", () => {
  for (const [id, label] of [
    ["unlocking", "Waiting for funds from the pool"],
    ["withdrawable", "Funds unlocked · ready to return to treasury"],
    ["underfunded", "Insufficient liquid funds"],
    ["delayed", "Awaiting payout window"],
    ["expired", "Expired · not paid"],
    ["failed", "Payout failed · retry available"],
  ] as const) {
    const { treasury } = simulationFrame({ ...INITIAL_RUN, step: stepIndex(id) });
    const spend = treasury.spends[0];
    assert.equal(payoutState({ spend, block: treasury.clock.block, validFrom: spend.validFrom, expires: spend.expireAt,
      free: treasury.free, unlocking: treasury.pool?.unlocking }), label);
  }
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
    assert.ok(started.revision > 0 && started.revision <= 2_147_483_647);
    const advanced = await changeSimulation(started.revision, "next");
    assert.ok(advanced);
    assert.equal(advanced.step, 1);
    assert.deepEqual(await readSimulation(), advanced);
    const page = await simulationEvents(started.revision);
    assert.equal(page.frames.length, 1);
    assert.equal(page.nextCursor, advanced.revision);
    assert.equal((await simulationEvents(page.nextCursor)).frames.length, 0);
    assert.equal(await changeSimulation(advanced.revision, "next", stepIndex("paid")), null);
    const rejected = await changeSimulation(advanced.revision, "next", stepIndex("rejected"));
    assert.ok(rejected);
    assert.equal(rejected.step, stepIndex("rejected"));
    assert.equal(await changeSimulation(rejected.revision, "next"), null);
    const branch = await simulationEvents(advanced.revision);
    assert.equal(branch.nextCursor, rejected.revision);
    assert.deepEqual(branch.frames, [simulationEvent(rejected)]);
    assert.deepEqual(simulationEvent(rejected).events.map((event) => event.kind), ["Rejected"]);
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
