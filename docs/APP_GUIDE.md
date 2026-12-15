# Application guide

The application is a local web page for building a case, checking it, solving it and reading the
results, with maps and charts. It runs on your own computer: `rno ui` starts a small server on
`127.0.0.1` (not reachable from other computers) and opens it in your browser.

## Install and start

You need Python 3.11 or newer. The built application and the solver come with the package; Node.js
is not needed.

```bash
python -m venv .venv
# Windows:      .venv\Scripts\activate
# macOS/Linux:  source .venv/bin/activate
pip install "recycling_network_optimization @ git+https://github.com/oikonomouvasilis/recycling_network_optimization"
rno ui
```

The browser opens `http://127.0.0.1:8765/`. Stop the application with Ctrl+C in the terminal.

| Option | Default | Meaning |
|---|---|---|
| `--workspace <folder>` | `~/rno-workspace` | where your cases and runs are kept |
| `--port <n>` | 8765 | another port if 8765 is in use |
| `--no-browser` | off | do not open the browser |

The map background is loaded from OpenStreetMap, so it needs an internet connection; without one
the maps show the points on an empty background. Another tile server (also a local one) can be set
in Settings, under "Map background".

## The screen

- **Top bar:** open a case, make a new one, or load the Greek example. The badge on the right
  shows whether the saved case passes its checks (click it for the full list). Save writes your
  changes to the case folder.
- **Steps bar:** the nine steps of a case. Green = complete, yellow = complete with warnings,
  red = a check failed, grey = not done yet or optional and not used. Click a step to open it.
- **Guide:** each page starts with what it is for and its steps in order. Close it when you no
  longer need it; "Show the guide for this page" brings it back.
- **(i) buttons:** next to every field, table column and chart: what it is, where the model uses
  it, and its formula.

Every table can be edited like a spreadsheet (paste from Excel works), imported from CSV or Excel,
and exported as CSV or XLSX. Every chart can be saved as PNG or SVG, and maps as PNG.

## The nine steps

### 1. Settings

Values that hold for the whole case.

1. Give the case a name, the currency and the base price year; every amount is converted to prices of that year.
2. Choose the numbers of facilities p to solve, for example 2 to 5. Each p is solved on its own.
3. Enter the costs of the model: capacity utilization, default rent, discount rate and, only if a real budget exists, an investment limit.
4. Enter the truck: payload per trip, maximum payload, fuel use empty and full, diesel price, CO₂ per litre and CO₂ price.
5. Save. The badge at the top right shows whether the saved case passes its checks.

### 2. Demand nodes

The places where recyclables are collected, with their quantity per year.

1. Import a file (CSV or Excel) or type the rows: id, name, region, latitude, longitude and demand in tonnes per year.
2. Look at the map: every node should stand where it belongs. Points closer than 20 km are grouped; click a group to open it.
3. Fix every failed check under the table.
4. Save.

### 3. Candidate sites

The places where a sorting centre may be built.

1. Import a file or type the rows: id, name, latitude, longitude and, if known, the rent of that site.
2. Switch a site off with the active column to keep it in the file but out of the model.
3. Check the sites on the map and fix every failed check.
4. Save.

### 4. Facility sizes

The sizes a sorting centre can have, and what each one costs.

1. Add one row per size: capacity in tonnes per year, operating cost per year, floor area and the year of its prices.
2. Add the investment components of every size (for example equipment and works), each with its cost and its life in years.
3. Read the annual fixed cost of each size in the table; it is what the model compares.
4. Save.

### 5. Road network

Which site each node may use, how far it is by road and what the tolls cost.

1. Import the node × site matrices of distance and tolls, or the table of pairs. A pair that is not listed cannot be used.
2. Check the ratio of road to straight-line distance: values far above 3 usually mean a wrong coordinate or distance.
3. Optional: get the road routes from OSRM to draw real roads on the maps. They change the maps only, not the costs.
4. Save.

### 6. Sea transport

Only for nodes that need a ship (islands). Leave this page empty if none does.

1. Enter the sea legs: two ports and the truck fare one way.
2. Enter, for each node and site that need a ship, the legs used in order.
3. Optional: add the ports with coordinates to draw the legs on the map.
4. Save.

### 7. Price index

Converts amounts from the year of their source to the base price year.

1. Enter one index value for every year that appears in a price year of the case.
2. Name the index and its source, so the conversion can be checked later.
3. Check that every price year in use has a value, then save.

### 8. Scenarios & run

Changes of one or more values against the base case, and the run.

1. Read the scenarios: each one names the value it changes. Switch off the ones you do not want to run.
2. To change several values together, select the scenarios and combine them.
3. Read the run plan: every active scenario is solved for every p; combinations that cannot be feasible are listed before solving.
4. Choose whether to find the second-best layout too, set the time limit and run.
5. Open the results when the run is done.

### 9. Results

The solutions of a run, compared and one by one.

1. Comparison: the base case by p, every scenario against the base, and the charts.
2. Solution: choose one solve to see its map, costs, open sites and assignment.
3. Download the tables and charts you need (CSV, XLSX, PNG, SVG).
4. Previous runs: open any earlier run of this workspace.

## Results in detail

- **Base case by p:** total cost per year and its parts, investment, open sites, gap and time,
  the check of the solution (✓), the LP relaxation bound and, if asked for, the second-best layout.
- **Scenarios × p:** every scenario against the base case with the same p, and whether the open
  sites stay the same.
- **All costs by scenario:** every scenario for one p, sorted by total cost, with the three cost
  parts and the change from the base.
- **Tornado:** the change of the total cost per scenario, largest first.
- **Solution:** the map with every assignment along its road route (ship legs dashed), the costs,
  the fill of every open site, and the tables of open sites and assignments.

The files behind every result are described in [data_flow.md](data_flow.md); the input files in
[INPUT_FORMAT.md](INPUT_FORMAT.md). The command line does the same without a browser:
[CLI_GUIDE.md](CLI_GUIDE.md).
