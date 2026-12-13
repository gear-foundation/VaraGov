import assert from "node:assert/strict";
import test from "node:test";
import { parseReferendumInfo, refundableDeposits } from "../lib/chain/referenda";

const block = { toNumber: () => 100 };
const absent = { isSome: false };
const deposit = (who: string) => ({ isSome: true, unwrap: () => ({ who }) });
const submission = deposit("proposer");
const decision = deposit("decision depositor");

test("refund eligibility follows the terminal status and deposits still on chain", () => {
  for (const [status, expected] of [
    ["Approved", ["decision", "submission"]],
    ["Cancelled", ["decision", "submission"]],
    ["Rejected", ["decision"]],
    ["TimedOut", ["decision"]],
  ] as const) {
    const ref = parseReferendumInfo(1, { [`is${status}`]: true, [`as${status}`]: [block, submission, decision] });
    assert.ok(ref);
    assert.equal(ref.decisionDepositWho, "decision depositor");
    assert.deepEqual(refundableDeposits(ref), expected);
  }

  const approvalAfterRefund = parseReferendumInfo(1, { isApproved: true, asApproved: [block, absent, decision] });
  const cancellationWithoutDecisionDeposit = parseReferendumInfo(1, { isCancelled: true, asCancelled: [block, submission, absent] });
  const killed = parseReferendumInfo(1, { isKilled: true, asKilled: block });
  assert.ok(approvalAfterRefund && cancellationWithoutDecisionDeposit && killed);
  assert.deepEqual(refundableDeposits(approvalAfterRefund), ["decision"]);
  assert.deepEqual(refundableDeposits(cancellationWithoutDecisionDeposit), ["submission"]);
  assert.deepEqual(refundableDeposits(killed), []);
  assert.deepEqual(refundableDeposits({ ...approvalAfterRefund, phase: "deciding" }), []);
});
