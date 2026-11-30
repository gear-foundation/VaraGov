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
