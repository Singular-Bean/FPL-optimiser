# Team optimiser — implementation plan

Port the two squad-optimisation features of `boringFPL.py` into the React app:

1. **Optimal £100m team** — the 15-man squad with the highest weighted `selected_by_percent` that can be bought for £100.0m.
2. **Optimal team given my transfers and budget** — keep at least `15 − availableTransfers` of my current squad and maximise the same objective within my total funds.

Plus the supporting pieces both features need: a view of my current squad (with derived selling prices), my bank and total funds, and a weighted-ownership score so results can be compared against the current squad.

All endpoint field names below were verified against the live API on **2026-11-30** (Gameweek 12 current, 13 next) using manager ID 133766 as the sample. Anything not directly observed is explicitly marked *unverified*.

---

## 1. Key decision: no FPL login — public manager ID only

The app will **not** implement FPL account login (confirmed with the developer: not needed initially, and the project rules in `CLAUDE.md` prohibit collecting FPL credentials, using private endpoints, or forwarding session tokens). Everything the features need is available publicly:

| What `boringFPL.py` got from `/api/my-team/{id}/` (private) | Public replacement |
| --- | --- |
| `picks` (squad, roles, captaincy) | `entry/{id}/event/{gw}/picks/` |
| `picks[].selling_price` | Derived from `entry/{id}/transfers/` + price history (§4.2) |
| `transfers.bank` | `entry/{id}/history/` current-season rows (`bank` field) |
| Transfer count/quota | Not public — user input (§4.4) |

The Bearer token embedded in `boringFPL.py` must not be ported into this project. It is also committed to the repository; it is short-lived (1-hour expiry in its payload) so the risk is low, but it should be removed from the file in a cleanup commit.

Consequence to honour from `CLAUDE.md`: derived selling prices are *estimates from public data*, not the authoritative values the site shows a logged-in manager. The UI must label them as **"estimated"**, and we validate the estimation against real data during implementation (§8).

---

## 2. Data requirements (verified 2026-11-30)

| Endpoint | Fields used | Notes |
| --- | --- | --- |
| `bootstrap-static/` (already fetched) | `elements[]` (`id`, `web_name`, `now_cost`, `element_type`, `team`, `selected_by_percent`), `events[]` (`is_current`, `finished`, `deadline_time`), `game_settings.transfers_sell_on_fee` | `selected_by_percent` is a **string** (`"75.6"`) — parse explicitly. `transfers_sell_on_fee: 0.5` confirms the 50% sell-on rule. 675 players this season. |
| `entry/{id}/` | `name`, `started_event`, `current_event`, `last_deadline_bank`, `last_deadline_value`, `last_deadline_total_transfers` | Manager identity and deadline-state funds. |
| `entry/{id}/history/` | `current[]` per finished GW: `event`, `bank`, `value`, `event_transfers`, `event_transfers_cost`, `points_on_bench`; `chips[]` (`name`, `event`) | `chips` identifies wildcard/free-hit gameweeks (sample manager: wildcard in GW 5). `value` = bank + squad sell value at that GW. |
| `entry/{id}/event/{gw}/picks/` | `picks[15]` (`element`, `position`, `multiplier`, `is_captain`, `is_vice_captain`, `element_type`), `active_chip`, `entry_history`, `automatic_subs` | Positions 1–11 = starting XI, **12 = substitute goalkeeper** (verified: position 12 held the second `element_type` 1), 13–15 = outfield bench in order. Picks for the upcoming GW are not published until its deadline. |
| `entry/{id}/transfers/` | `element_in`, `element_in_cost`, `element_out`, `element_out_cost`, `event`, `time` | The two `*_cost` fields are the **prices paid/received in tenths of £m** — this is what makes selling prices derivable from public data. |
| `element-summary/{playerId}/` | `history[]` rows per finished GW with `value` (player price in tenths at that GW) | Verified for one player: one row per gameweek 1–12, no gaps. *Unverified:* whether rows are omitted for gameweeks a player did not play (would leave price-change gaps — see §10). |

New endpoint functions go in `src/api/fpl.js` alongside the existing `getBootstrapStatic`; new query hooks in `src/hooks/`.

---

## 3. New modules

```
src/
  api/fpl.js                    # + getEntry, getEntryHistory, getEntryPicks, getEntryTransfers, getElementSummary
  hooks/
    useManagerData.js           # composes entry/history/picks/transfers queries for one manager id
    useOptimiser.js             # runs the solver over bootstrap data, exposes pending/result/error
  lib/
    benchWeights.js             # the four bench-activation probabilities + provenance comment
    squad.js                    # squad reconstruction, selling prices, bank/total funds
    squad.test.js
    ownership.js                # weighted-ownership score for a squad (current + optimised)
    ownership.test.js
    optimiser.js                # MILP formulation + candidate pruning
    optimiser.test.js
    __fixtures__/               # small deterministic JSON fixtures
components/ (app-specific, sibling to ui/)
    ManagerPanel.jsx            # id input, manager summary card
    SquadTable.jsx              # 15 rows: role, player, team, price, ownership, captain
    TransferDiff.jsx            # players out / in vs current squad
    OptimiserPanels.jsx         # tabs + controls for the two features
```

`App.jsx` grows a manager section and tabs; still a single page, so **no React Router yet**.

---

## 4. Core derivations (`src/lib/squad.js`, pure and unit-tested)

### 4.1 Owned squad reconstruction

1. Take `picks` for the latest gameweek whose deadline has passed (`gw ≤ current_event`), computed from bootstrap `events` so no probing requests are needed.
2. Apply any transfers with `event > gw` (post-deadline moves for the upcoming gameweek): `element_out` leaves, `element_in` joins.
3. **Assumption (confirmed with the developer): the Free Hit chip is never used.** No free-hit handling is implemented; wildcard transfers are permanent ownership changes and need no special casing.

### 4.2 Estimated selling prices — rule validated 15/15 against a real squad

The initial 15-man squad is **not** in the transfer history, so its purchase price must come from price history; everything else comes from transfers directly:

- Bought via transfer: `element_in_cost` from the transfer record (verified present).
- Held since the start of season: the `value` in `element-summary/{id}/history` for round `started_event`.

**Sell-on rule** (implemented in `estimateSellingPrice`), where `now` is `bootstrap` `now_cost`:

```
sell = min(purchase + floor(max(now − purchase, 0) × transfers_sell_on_fee), now)
```

Price falls cancel price rises one-for-one *before* the sell-on fee is applied, so only the purchase price and the current price matter — no price-history trail is needed once the purchase price is known. Sold-and-rebought players restart from the new `element_in_cost`.

**Validation evidence:**

1. **15/15 selling prices from the manager's own squad** (transcribed from a screenshot of the FPL pitch view on 2026-12-01, covering rises, falls, rise-then-fall and fall-below-purchase patterns) — reproduced exactly, with total squad value 988 + bank 15 = £100.3m matching the manager's account. This test runs permanently in `squad.test.js`.
2. **14/15 recorded transfer payouts** (`element_out_cost` on the frozen ledger fixture) reproduced exactly; the fifteenth is a gameweek-resolution timing artefact (the player was sold in a window where the price dropped after the transfer), within a tenth. Also permanent in `squad.test.js`.

An earlier iterative rule (full falls subtracted from half-of-rises profit, floored at `min(purchase, current)`) matched 12/15 of the live squad and was replaced after the screenshot exposed the difference: falls erode the rise count itself, not the accumulated half-profit.

**Important negative finding:** the aggregate `history.value − history.bank` is *not* bank plus squad sell value — on the snapshot it tracks bank plus squad **market** value (Σ `now_cost`) within a couple of tenths. It is therefore display-only in the app and never used to validate derived prices.

Because transfer-bought players need no price history, `element-summary` requests are made only for players held since before their first recorded transfer (typically a minority of the squad).

### 4.3 Bank and total funds

- `bank = history.current[last].bank` (tenths), adjusted for transfers after that gameweek: `bank += Σ element_out_cost − Σ element_in_cost` over those transfers.
- `totalFunds = Σ estimatedSellingPrices + bank` — the budget for feature 2.
- Sanity check: `totalFunds ≈ history.current[last].value + post-deadline transfer delta`. Mismatches surface as a warning in the UI, never silently corrected.

### 4.4 Available transfers

Transfer quota, free-transfer rolls and chip state are not public. The user enters it (1–15, default 2) in the feature-2 panel; we display `entry.last_deadline_total_transfers` and the gameweek `event_transfers` for context. No attempt to infer rolls.

### 4.5 Bench weights and the ownership score

`src/lib/benchWeights.js` hard-codes the values from the developer's historical analysis (documented provenance in a comment):

```js
export const BENCH_WEIGHTS = {
  sub1: 0.6955, sub2: 0.3110, sub3: 0.0925, subGk: 0.0459, starter: 1.0,
}
```

- **Current squad score**: computed on the **best valid arrangement** of the 15 owned players (`optimiseArrangement` — enumerate the eight valid formations, start the most-owned per position, bench the rest in ownership order; exact by construction). The literal published picks layout is deliberately *not* used: automatic substitutions and manual bench order can leave high-ownership players out of the XI, understating the squad and making the comparison with the optimiser (which also chooses its arrangement) unfair.
- **Optimised squad score**: computed from the solver's actual role assignment (not an index-ordered map). This removes the `weightingMap` / `weightingMap2` ambiguity in the Python script, where the bench-GK weight sits at different positions in the two arrays.

Captain/vice for optimised squads: highest `selected_by_percent` **among the starting XI**, vice next (the Python's `nlargest(2)` can name a benched player as captain — not ported). Captaincy is display-only; it does not affect the ownership objective.

---

## 5. Optimiser (`src/lib/optimiser.js`)

One MILP formulation covering both features (the two Python functions differ only in the retention constraint). Pure JS, no React, deterministic given its inputs.

**Variables** — per candidate player `i`: `starter[i]`, `sub1[i]`, `sub2[i]`, `sub3[i]`, `subGk[i]`, all binary.

**Objective** — maximise `Σ selected_by_percent[i] × (starter + w1·sub1 + w2·sub2 + w3·sub3 + wGk·subGk)`.

**Constraints** — as in `boringFPL.py`:

- Budget: `Σ cost[i] × (all roles) ≤ maxBudget` (tenths; feature 1: 1000, feature 2: total funds)
- Cost vector: estimated selling price for owned players, `now_cost` for everyone else (the Python's `now_cost` overwrite, made explicit)
- Mutual exclusivity of the five roles per player; position squad counts 2 GK / 5 DEF / 5 MID / 3 FWD
- Slot counts: 11 starters, 1 of each bench role; starting GK 1, bench GK 1
- Formation bounds for the XI: DEF 3–5, MID 2–5, FWD 1–3
- ≤ 3 per club across the 15
- Feature 2 only: `Σ (all roles)[owned players] ≥ 15 − availableTransfers`

**Captaincy** assigned after solving (§4.5).

### Solver choice — decided (phase-0 spike, 2026-11-30)

**`javascript-lp-solver` 1.2.0** is adopted. Benchmarked on the live bootstrap-static pool with the exact model above (1195 binaries pruned / 3375 full):

| Model | Solve time | Result |
| --- | --- | --- |
| Full pool (675 players) | ~200 ms | objective 49629383 (scaled units), all constraints validated independently |
| Pruned pool (239 players) | ~50 ms | identical objective and squad |
| Tie-break sequence (3 solves) | ~300 ms | valid, deterministic |

(The spike first recorded 50071449; that model wrongly allowed outfield players to fill the substitute-goalkeeper bench slot, which FPL does not. Constraining bench roles by position — as the Python script did — gives 49629383 and slightly lower ownership-weighted scores for squads with a highly-owned backup keeper.)

No WASM fallback (`glpk.js`) needed. The spike and subsequent debugging surfaced these library quirks, which the implementation must respect:

1. **Explicit zero coefficients** on variables produced spurious infeasibility — keep coefficient maps sparse (omit every 0).
2. **Orphan constraints** (a constraint with no variable coefficients) are silently ignored or report spurious infeasibility — every constraint must be wired, including `budget` after refactors.
3. **A floor (min bound) on the objective's own key** reports infeasible even when satisfiable — floors always use duplicated keys (`scoreFloor`, `retainedFloor`).
4. **Min-bound floors inside minimisation directions** also report spurious infeasibility, and **negated-coefficient objectives** return suboptimal solutions. All stages therefore maximise non-negative objectives: `score`, `keepGood = 31 − keep`, `cheap = 2000 − cost`.
5. **Malformed models can silently return constraint-violating assignments** — every stage's solution is re-validated independently and failures throw rather than render.

The objective is computed in **scaled integer units** (ownership tenths × weight × 10,000; e.g. starter weight 10000, sub 1 weight 6955) so floors are exact and tie-break tolerances are integer-safe.

### Candidate pruning (keeps the model small without losing optimality)

Per position, keep the union of:

1. Players **not dominated** (no other player at that position with both ownership ≥ theirs and cost ≤ theirs, strictly better in one) — exact for any budget level;
2. Top 3 by ownership **per (position, club)** — covers cases where the dominator is blocked by the club limit;
3. The cheapest few per position (budget enablers).

The prune is exact-safe for this objective; a test asserts the pruned optimum equals the full-pool optimum on a frozen snapshot (§8).

### Determinism and tie-breaking (confirmed with the developer)

Ownership ties can produce multiple equally optimal squads. Among optima, the solver applies a lexicographic tie-break as three consecutive solves (each fast per the spike):

1. **Maximise the ownership objective** → Z\*;
2. **Among score ≥ Z\***: maximise retained current players (fewest transfers out) — feature 2 only;
3. **Among those**: minimise total squad cost.

Feature 1 has no current-squad constraint, so it applies the cost tie-break only. The result is deterministic and reproducible.

---

## 6. Data fetching flow

`bootstrap-static` → (on entering a manager ID) `entry`, `entry-history`, `transfers`, `picks` (parallel) → owned player IDs → `element-summary` per owned player (~15 requests, bounded — justified because no aggregate endpoint provides price history).

- Query keys: `['fpl','entry',id]`, `['fpl','entry-history',id]`, `['fpl','transfers',id]`, `['fpl','picks',id,gw]`, `['fpl','element-summary',playerId]`; bootstrap stays `['fpl','bootstrap']`.
- staleTime 5 minutes throughout (matches existing `useBootstrapStatic`); refetch is manual.
- Dependent queries gated with `enabled`; manager ID stored in `localStorage` as a non-sensitive preference (public data only, so this is within the project rules).
- The optimiser runs client-side on already-fetched data via a button, not on render — no polling, no automatic solves.

---

## 7. UI

Single page (`App.jsx`), additions above the existing gameweek/players cards:

1. **Manager panel** — manager ID input + load button; shows manager name, current GW, bank, estimated squad value, total funds, transfers made. Handles unknown ID (upstream 404) with a clear error.
2. **My squad table** — 15 rows: role (from picks position), player, team, estimated selling price (labelled "estimated"), current price, ownership %, captain/vice badges. Footer row with the weighted ownership score.
3. **Tabs (shadcn `Tabs`)**:
   - *Optimal £100m team*: run button → squad table + score + delta vs current squad.
   - *Optimise transfers*: available-transfers input (default 2) → squad table + score delta + **Out / In** lists (like the Python's printed diffs).
4. All states handled per `CLAUDE.md`: loading, error, empty (no picks published yet / manager not started), unavailable-data (picks not public before deadline; missing element-summary rows), and season-transition (e.g. no finished gameweeks). Wide tables scroll horizontally on small screens; prices via `formatPrice`, ownership to 1 dp, deadlines in labelled UK time (existing helpers in `src/lib/fpl.js`).

Estimated selling prices are always labelled as derived estimates, per the project rule about not presenting estimates of private data as facts.

---

## 8. Testing (Vitest, fixtures in `src/lib/__fixtures__/`)

- **Selling prices**: rises only; falls only; interleaved rise/fall; sold and rebought; initial-squad purchase price from history; final step from last history row to `now_cost`.
- **Squad reconstruction**: post-deadline transfers; wildcard week; free-hit fallback.
- **Bank / total funds**: with and without post-deadline transfers; the `value − bank` cross-check.
- **Ownership score**: picks-position weighting vs solved-role weighting.
- **Optimiser**: small hand-built pools with known optima — budget binds, club limit binds, formation forces a cheap enabler, retention constraint forces keeping low-ownership players; pruned pool == full pool on the frozen snapshot; objective-score assertions (not exact squads) where ties exist.
- **Parity check with the Python**: freeze one snapshot (bootstrap + manager 133766's entry data) as a fixture and confirm the JS weighted score matches `boringFPL.py`'s output for the same input — one-off, documented, not part of CI fixtures' live dependency.

No test touches the network; all fixtures are static JSON committed under `__fixtures__/`.

---

## 9. Implementation phases

| Phase | Content | Exit check |
| --- | --- | --- |
| 0 | Solver spike: **done** — `javascript-lp-solver` 1.2.0 adopted (~50–320 ms per solve sequence); quirks and mitigations recorded in §5 | Complete |
| 1 | `benchWeights.js`, `squad.js`, `ownership.js` + fixtures/tests | `npm test` green; cross-check §4.2 holds on frozen snapshot |
| 2 | `optimiser.js` (formulation, pruning, benchmark) + tests | Pruned == full optimum on fixture; solve time measured |
| 3 | API client endpoints + `useManagerData` / `useOptimiser` hooks | Manager data loads in browser against the dev proxy |
| 4 | UI: manager panel, squad table, tabs, diffs, all states | `npm run lint`, `npm test`, `npm run build`; manual browser check of both features and error paths |
| 5 | README update (features, manager-ID usage, estimation caveats); cleanup commit removing the token from `boringFPL.py` | App left runnable; summary of unverified behaviour |

Each phase leaves the app runnable; no deployment work in this feature.

---

## 10. Risks, limitations and open questions

1. **Sell-on rounding rule** — the cumulative `floor(rise × 0.5)` form is the community-standard interpretation of `transfers_sell_on_fee = 0.5`; the exact treatment of interleaved rises/falls is *unverified*. Validation: compare every derived selling price against the real values the developer sees in their logged-in FPL account for their own squad; adjust the rule if any disagree.
2. **Price-history gaps** — if `element-summary` omits rows for gameweeks a player did not feature, price changes in those weeks must be attributed to the surrounding interval (ordering ambiguity between a rise and a fall is worth at most £0.1m). Handle conservatively and flag affected players in the UI only if it matters in practice.
3. **Free Hit weeks** — assumed never used (developer decision). If a free-hit gameweek occurs, the displayed squad and prices would be wrong for that week; revisit only if the developer starts using the chip.
4. **Transfer quota** — not public; user input. The plan does not attempt to infer free-transfer rolls or chip availability.
5. **Solver quirks** — the four jsLPSolver behaviours in §5 are handled in the optimiser module (sparse coefficients, no orphan constraints, duplicated floor keys, mandatory re-validation of solutions).
6. **Provisional live data** — `selected_by_percent` and prices move during the season; 5-minute staleTime and manual refetch keep this bounded.

## 11. Deliberately out of scope

FPL login / private endpoints, multi-manager history storage, chips-aware optimisation, deployment (`vercel.json` only when deployment is actually configured), and any change to the existing bootstrap smoke-test page beyond adding the new sections.

## 12. Transfer-versus-hold assessment (added 2026-12-02, developer-approved)

The transfers optimiser sometimes recommends spending a lone free transfer on a bench swap worth a fraction of a weighted-ownership point — technically optimal, practically wasteful. The fix (developer's "Option D") compares making the move now against rolling the transfer, using three additional optimiser runs on today's data (`src/lib/transferDecision.js`):

- **A**: best squad with k transfers from the current squad — the move now;
- **B**: best squad with k+1 transfers — what rolling enables next week;
- **C**: best squad with k transfers from A's resulting squad — the follow-up still reachable after the move.

Verdict: **transfer now** iff `score(A) + score(C) > baseline + score(B)`, i.e. `2·gainNow + followUp > gainWithExtra` — banking a gain a week earlier counts on this week's pitch *and* inside next week's squad. The rule is comparative, so the bar adapts to the current landscape (flat weeks accept small gains; pre-deadline crunches advise patience) rather than using an arbitrary threshold. Its single assumption — next week's landscape is proxied by this week's, one-week horizon — is stated in the UI, and the truncated horizon biases slightly toward holding. A tie resolves to holding (a zero-gain transfer is strictly worse than rolling). Rejected alternatives: a fixed gain threshold (wrong in some budget/deadline regimes), a bench-vs-starter heuristic (subsumed by the model), expected-points projections (scope explosion), and empirical distributions from logged history (cold start + storage rules; deliberately skipped for now). A natural later extension reuses the same frame for −4 hit decisions (option value replaced by a flat four-point cost).
