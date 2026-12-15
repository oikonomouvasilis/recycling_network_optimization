# How information flows through the tool

Everything runs on your own computer. The solver (HiGHS) is part of the Python package, and the
application is a local web page served by `rno ui` on `127.0.0.1`. Nothing leaves the computer,
with two exceptions: the map background (tiles from OpenStreetMap; the URL can be changed in
Settings) and the optional download of road routes from an OSRM server (`rno routes` or the
button on the Road network page).

## From input files to results

```mermaid
flowchart TD
    subgraph IN["Case folder (inputs)"]
        CFG["config.yaml<br/>single values"]
        REQ["nodes.csv · sites.csv · sizes.csv<br/>capex.csv · road.csv"]
        OPT["sea_legs.csv · sea_paths.csv · ports.csv<br/>price_index.csv · scenarios.csv"]
        GEO["routes.geojson<br/>(maps only)"]
    end

    IN --> LOAD["io.load_case<br/>read and type every table"]
    LOAD --> VAL["io.validate<br/>checks of the case"]
    VAL -->|errors| STOP["nothing is solved;<br/>the report lists what to fix"]
    VAL -->|valid| SC["scenarios.apply_scenario<br/>copy of the case with the changes of one scenario"]
    SC --> PRICE["prices<br/>every amount to the base price year"]
    PRICE --> PREP["prep.prepare<br/>P1 fixed cost C^f_is<br/>P2 trips, P3 litres<br/>P4 assignment cost C^A_ij"]
    PREP --> PRE["model.precheck<br/>infeasible without solving?"]
    PRE -->|yes| INF["result: infeasible + cause"]
    PRE -->|no| MILP["model._build + HiGHS<br/>objective (1), constraints (2)–(9)"]
    MILP --> CHK["model.verify<br/>every constraint and the objective,<br/>checked again without the solver"]
    CHK --> LP["LP bound and,<br/>if asked, second-best layout"]
    LP --> REP["report.write_run<br/>one folder per scenario and p"]
    INF --> REP
    REP --> SUM["report.write_summary<br/>one row per solve + stability"]
```

`runner.run_batch` drives the part from the scenario to the summary for every scenario and every
value of p. The command line (`rno run`) and the application (button Run) call the same function,
so they give the same results.

## Which file does what

| File | Required | Written by | Read by | Content |
|---|---|---|---|---|
| `config.yaml` | yes | you or the Settings page | `io` | base price year, currency, p, utilization, truck, fuel, diesel, CO₂, discount rate, default rent, investment limit |
| `nodes.csv` | yes | you or page 2 | `io`, `prep` | demand nodes: id, name, region, coordinates, tonnes per year |
| `sites.csv` | yes | you or page 3 | `io`, `prep` | candidate sites: id, name, coordinates, rent, active |
| `sizes.csv` | yes | you or page 4 | `prep` | sizes: capacity, operating cost, area, price year |
| `capex.csv` | yes | you or page 4 | `prep` | investment components of every size, with cost and life |
| `road.csv` | yes | you or page 5 | `prep` | allowed node–site pairs: road distance, toll, price year |
| `sea_legs.csv` | no | you or page 6 | `prep` | ship legs: two ports and the truck fare one way |
| `sea_paths.csv` | no | you or page 6 | `prep` | legs used by each pair that needs a ship |
| `ports.csv` | no | you or page 5/6 | maps only | ports with coordinates |
| `price_index.csv` | yes if any price year differs from the base year | you or page 7 | `prices` | index value per year |
| `scenarios.csv` | no | you or page 8 | `scenarios` | changes against the base case |
| `routes.geojson` | no | `rno routes` or page 5 | maps only | road geometry of the pairs; never used in costs |
| `sources.csv`, `README.md` | no | you | people | where each value comes from |

The exact columns and rules are in [INPUT_FORMAT.md](INPUT_FORMAT.md).

## Results

```mermaid
flowchart LR
    RUN["one run<br/>(scenarios × p)"] --> F1["&lt;date&gt;_&lt;scenario&gt;_p&lt;p&gt;/<br/>one folder per solve"]
    RUN --> S["&lt;date&gt;_summary.csv / .xlsx<br/>one row per solve"]
    F1 --> A["solution.json"]
    F1 --> B["open_sites.csv"]
    F1 --> C["assignment.csv"]
    F1 --> D["costs.csv"]
    F1 --> E["solver.log"]
    F1 --> G["run_meta.json"]
```

| File | Content |
|---|---|
| `solution.json` | everything about the solve: status, cause, costs, open sites, assignment, checks, LP bound, second-best layout |
| `open_sites.csv` | open sites with size, capacity, inflow, fill, fixed cost and investment |
| `assignment.csv` | every node with its site, demand, distance, ship, tolls and fares, fuel and CO₂, C^A |
| `costs.csv` | fixed, tolls and fares, fuel and CO₂, total per year |
| `solver.log` | the HiGHS log |
| `run_meta.json` | version of the tool and of HiGHS, SHA-256 of every input, solver options, time, gap, result of the checks |
| `<date>_summary.csv` | one row per solve: costs, investment, open sites, stability against the base, gap, time, checks, LP bound, second-best layout |

In the application the same files are under the workspace, and the Results page also exports
the summary as XLSX, every solve as one XLSX workbook, every chart as PNG or SVG and the map as PNG.
Every input table can be exported as CSV or XLSX from its page.

## Where things are on disk

```
Command line                          Application (rno ui)
------------                          --------------------
<case folder>/                        <workspace>/              default: ~/rno-workspace
    config.yaml, *.csv                    cases/<case name>/    one case, same files as on the left
    routes.geojson (optional)             runs/<run id>/
<out folder>/          default: runs/         run.json          parameters and status of the run
    <date>_<scenario>_p<p>/                   <date>_<scenario>_p<p>/
    <date>_summary.csv                        <date>_summary.csv
```

Run folders are never overwritten: a second run on the same day gets the suffix `_2`, `_3`, ...

## The Greek case

The Greek inputs in `cases/greece/` were exported from a data workbook kept by the authors
(the source of every value and the conversions of years and units), so that the CSV files are
never edited by hand. `cases/greece/README.md` and `sources.csv` give the source of every value.
