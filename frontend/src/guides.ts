/** The steps of the application and the guide shown at the top of each page.
 *  The same text is in docs/APP_GUIDE.md: change both together. */

export const STEPS = [
  { id: "settings", label: "Settings" },
  { id: "nodes", label: "Demand nodes" },
  { id: "sites", label: "Candidate sites" },
  { id: "sizes", label: "Facility sizes" },
  { id: "road", label: "Road network" },
  { id: "sea", label: "Sea transport" },
  { id: "index", label: "Price index" },
  { id: "scenarios", label: "Scenarios & run" },
  { id: "results", label: "Results" },
] as const;

export type Screen = (typeof STEPS)[number]["id"];

/** Which checks of the case belong to which step (by the start of the check id). */
export const CHECKS_OF: Record<Screen, string[]> = {
  settings: ["config.", "capacity.feasible"],
  nodes: ["schema.nodes", "ids.nodes", "demand.", "coords.", "names.", "capacity.node_fits"],
  sites: ["schema.sites", "ids.sites", "sites.", "coords.", "names."],
  sizes: ["schema.sizes", "schema.capex", "ids.sizes", "sizes.", "capex."],
  road: ["schema.road", "road."],
  sea: ["schema.sea_legs", "schema.sea_paths", "schema.ports", "sea."],
  index: ["schema.price_index", "prices."],
  scenarios: ["schema.scenarios", "scenarios."],
  results: [],
};

/** Tables that must hold rows for the step to be complete; an empty list = nothing required. */
export const TABLES_OF: Record<Screen, string[]> = {
  settings: [], nodes: ["nodes"], sites: ["sites"], sizes: ["sizes", "capex"], road: ["road"],
  sea: [], index: ["price_index"], scenarios: [], results: [],
};

export const GUIDES: Record<Screen, { intro: string; steps: string[] }> = {
  settings: {
    intro: "Values that hold for the whole case.",
    steps: [
      "Give the case a name, the currency and the base price year; every amount is converted to prices of that year.",
      "Choose the numbers of facilities p to solve, for example 2 to 5. Each p is solved on its own.",
      "Enter the costs of the model: capacity utilization, default rent, discount rate and, only if a real budget exists, an investment limit.",
      "Enter the truck: payload per trip, maximum payload, fuel use empty and full, diesel price, CO₂ per litre and CO₂ price.",
      "Save. The badge at the top right shows whether the saved case passes its checks.",
    ],
  },
  nodes: {
    intro: "The places where recyclables are collected, with their quantity per year.",
    steps: [
      "Import a file (CSV or Excel) or type the rows: id, name, region, latitude, longitude and demand in tonnes per year.",
      "Look at the map: every node should stand where it belongs. Points closer than 20 km are grouped; click a group to open it.",
      "Fix every failed check under the table.",
      "Save.",
    ],
  },
  sites: {
    intro: "The places where a sorting centre may be built.",
    steps: [
      "Import a file or type the rows: id, name, latitude, longitude and, if known, the rent of that site.",
      "Switch a site off with the active column to keep it in the file but out of the model.",
      "Check the sites on the map and fix every failed check.",
      "Save.",
    ],
  },
  sizes: {
    intro: "The sizes a sorting centre can have, and what each one costs.",
    steps: [
      "Add one row per size: capacity in tonnes per year, operating cost per year, floor area and the year of its prices.",
      "Add the investment components of every size (for example equipment and works), each with its cost and its life in years.",
      "Read the annual fixed cost of each size in the table; it is what the model compares.",
      "Save.",
    ],
  },
  road: {
    intro: "Which site each node may use, how far it is by road and what the tolls cost.",
    steps: [
      "Import the node × site matrices of distance and tolls, or the table of pairs. A pair that is not listed cannot be used.",
      "Check the ratio of road to straight-line distance: values far above 3 usually mean a wrong coordinate or distance.",
      "Optional: get the road routes from OSRM to draw real roads on the maps. They change the maps only, not the costs.",
      "Save.",
    ],
  },
  sea: {
    intro: "Only for nodes that need a ship (islands). Leave this page empty if none does.",
    steps: [
      "Enter the sea legs: two ports and the truck fare one way.",
      "Enter, for each node and site that need a ship, the legs used in order.",
      "Optional: add the ports with coordinates to draw the legs on the map.",
      "Save.",
    ],
  },
  index: {
    intro: "Converts amounts from the year of their source to the base price year.",
    steps: [
      "Enter one index value for every year that appears in a price year of the case.",
      "Name the index and its source, so the conversion can be checked later.",
      "Check that every price year in use has a value, then save.",
    ],
  },
  scenarios: {
    intro: "Changes of one or more values against the base case, and the run.",
    steps: [
      "Read the scenarios: each one names the value it changes. Switch off the ones you do not want to run.",
      "To change several values together, select the scenarios and combine them.",
      "Read the run plan: every active scenario is solved for every p; combinations that cannot be feasible are listed before solving.",
      "Choose whether to find the second-best layout too, set the time limit and run.",
      "Open the results when the run is done.",
    ],
  },
  results: {
    intro: "The solutions of a run, compared and one by one.",
    steps: [
      "Comparison: the base case by p, every scenario against the base, and the charts.",
      "Solution: choose one solve to see its map, costs, open sites and assignment.",
      "Download the tables and charts you need (CSV, XLSX, PNG, SVG).",
      "Previous runs: open any earlier run of this workspace.",
    ],
  },
};
