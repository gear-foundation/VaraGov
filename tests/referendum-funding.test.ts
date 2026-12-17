import assert from "node:assert/strict";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { ReferendumTreasury } from "../components/ReferendumTreasury";
import type { DecodedCall, Referendum } from "../lib/chain/referenda";
import { referendumOutlook } from "../lib/chain/referendum-outlook";
import { TREASURY_ADDRESS } from "../lib/chain/treasury";

const referendum: Referendum = {
  index: 108, phase: "preparing", trackId: null, proposer: null, proposalHash: null, proposalLen: null,
  inlineHex: null, submittedAt: 100, decidingSince: null, confirmingUntil: null, decidedAt: null,
  tally: null, decisionDepositWho: null,
};
const call: DecodedCall = {
  hex: "0x0000",
  root: {
    kind: "call", section: "treasury", method: "spend", callIndex: "0x0000", docs: null, sails: null,
    args: [
      { name: "amount", type: "u128", value: "500000000000000000" },
      { name: "beneficiary", type: "AccountId", value: TREASURY_ADDRESS },
    ],
  },
};

function renderFunding(withdrawal: string | null) {
  const queries = new QueryClient();
  queries.setQueryData(["treasury"], {
    clock: { block: 120, timestamp: Date.UTC(2026, 11, 17), msPerBlock: 3000 },
    budget: { policy: "inactive", headroom: "126532029171689084", protectedReserve: null },
    pool: { balance: "3202312000000000000", unlocking: [{ era: 2512, ready: false, amount: withdrawal }] },
    poolUnavailable: false,
  });
  const html = renderToStaticMarkup(createElement(QueryClientProvider, { client: queries },
    createElement(ReferendumTreasury, { referendum, outlook: referendumOutlook(referendum), call, conditions: null, application: null }),
  ));
  const panel = html.match(/Funding and payout<\/h2>([\s\S]*?)<\/section>/)?.[1];
  assert.ok(panel);
  return panel;
}

test("the applicant sees the shortfall after the pending withdrawal and the planning figure is in details", () => {
  const [applicant, operations] = renderFunding("100000000000000000").split("<details");
  assert.match(applicant, /Available in the treasury now · <span[^>]*>126,532\.03 VARA/);
  assert.match(applicant, /Funds being withdrawn from staking · <span[^>]*>100,000 VARA/);
  assert.match(applicant, /Still needed after those funds return · <span[^>]*>273,467\.97 VARA/);
  assert.match(applicant, /Payout date pending/);
  assert.doesNotMatch(applicant, /373,467\.97|Settlement policy/);
  assert.match(operations, /Treasury operations[\s\S]*373,467\.97 VARA/);
});

test("an unreadable withdrawal does not produce a shortfall after withdrawals or a planning figure", () => {
  const panel = renderFunding(null);
  assert.match(panel, /Additional funds needed now · <span[^>]*>373,467\.97 VARA/);
  assert.match(panel, /Pending withdrawal amounts are unavailable/);
  assert.doesNotMatch(panel, /Still needed after those funds return|Treasury operations/);
});
