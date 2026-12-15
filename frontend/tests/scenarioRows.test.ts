// Tests of the Sensitivity helpers (run with `npm test`: Node's test runner, TypeScript types stripped).
import assert from "node:assert/strict";
import { test } from "node:test";
import { newId, splitScenarios, variationRows } from "../src/scenarioRows.ts";

const rows = [
  { scenario_id: "SC01", parameter: "diesel_eur_l", value: 1, v31_ref: "V31-1", description: "diesel -20%", active: 0 },
  { scenario_id: "SC05", parameter: "demand_multiplier", value: 0.9, v31_ref: "V31-4", description: "demand -10%", active: null },
  { scenario_id: "MIX", parameter: "sea_fare_multiplier", value: 1.2, v31_ref: null, description: "fares and diesel", active: null },
  { scenario_id: "MIX", parameter: "diesel_eur_l", value: 1.5, v31_ref: null, description: "", active: null },
];

test("a single-value scenario is own, a scenario that also changes another value is combined", () => {
  assert.deepEqual(splitScenarios(rows, ["diesel_eur_l"], ["diesel_eur_l"]), { own: ["SC01"], combined: ["MIX"] });
  assert.deepEqual(splitScenarios(rows, ["sea_fare_multiplier"], ["sea_fare_multiplier"]), { own: [], combined: ["MIX"] });
});

test("editing a value keeps the active flag and the reference column", () => {
  const out = variationRows(rows, [{ id: "SC01", value: 0.9, description: "diesel -28%" }], ["diesel_eur_l"]);
  assert.deepEqual(out, [{ scenario_id: "SC01", parameter: "diesel_eur_l", value: 0.9, v31_ref: "V31-1",
                           description: "diesel -28%", active: 0 }]);
});

test("an edited factor keeps its parameter name (alias) and a new one takes the first name", () => {
  const params = ["multiplier:nodes.demand_t", "demand_multiplier"];
  const out = variationRows(rows, [{ id: "SC05", value: 0.8, description: "demand -20%" },
                                   { id: "x_1", value: 1.1, description: "" }], params);
  assert.equal(out[0].parameter, "demand_multiplier");
  assert.equal(out[0].v31_ref, "V31-4");
  assert.equal(out[1].parameter, "multiplier:nodes.demand_t");
});

test("extra rows are written with each factor", () => {
  const out = variationRows([], [{ id: "R_1", value: 1.2, description: "rents +20%" }],
                            ["multiplier:sites.rent_eur_m2_month"],
                            (f) => [{ parameter: "rent_eur_m2_month", value: 5 * f }]);
  assert.deepEqual(out.map((r) => [r.parameter, r.value]), [["multiplier:sites.rent_eur_m2_month", 1.2], ["rent_eur_m2_month", 6]]);
  assert.deepEqual(splitScenarios(out, ["multiplier:sites.rent_eur_m2_month"],
                                  ["multiplier:sites.rent_eur_m2_month", "rent_eur_m2_month"]).own, ["R_1"]);
});

test("new ids skip the ids in use", () => {
  assert.equal(newId([{ scenario_id: "a_1" }, { scenario_id: "a_2" }], "a"), "a_3");
});
