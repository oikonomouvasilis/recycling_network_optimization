# Command line guide (`rno`)

The command line does everything the application does, without a browser: check a case, solve
it for several p and scenarios, and fetch road routes for the maps. It is the way to reproduce the
results of the article, to run many cases from a script, and to work on a server.

## Install

You need Python 3.11 or newer. Nothing else: the solver (HiGHS) comes with the package.

```bash
python -m venv .venv
# Windows:      .venv\Scripts\activate
# macOS/Linux:  source .venv/bin/activate
pip install "recycling_network_optimization @ git+https://github.com/oikonomouvasilis/recycling_network_optimization"
rno --version
```

From a clone of the repository: `pip install .` (or `pip install -e ".[test]"` to also run the tests
with `pytest`).

## Commands

| Command | What it does |
|---|---|
| `rno validate --case <folder>` | checks a case and prints a report; exit code 0 = valid, 1 = errors |
| `rno run --case <folder> [options]` | solves the case and writes the results |
| `rno routes --case <folder> [--server URL] [--pause s]` | fetches road routes for the maps into `routes.geojson` |
| `rno ui [--workspace <folder>] [--port 8765] [--no-browser]` | starts the application on this computer |

### `rno run`

| Option | Default | Meaning |
|---|---|---|
| `--case <folder>` | (required) | the case folder |
| `--p 2 3 4 5` | `p` of `config.yaml` | the numbers of facilities to solve |
| `--scenarios base` | `base` | `base`, `all` (base and every active scenario) or ids such as `SC01,SC06` (`BASE` for the base case) |
| `--budget <amount>` or `--budget none` | `budget_eur` of `config.yaml` | investment limit, constraint (9) |
| `--second-best` | off | also find the best layout other than the optimal one (one more solve per p) |
| `--out <folder>` | `runs` | where the results are written |
| `--time-limit <s>` | 600 | longest time for one solve |
| `--threads <n>` | 1 | solver threads (1 gives the same result on every computer) |
| `--seed <n>` | 0 | solver seed |

The case is checked first; if it has errors nothing is solved. Every solve is checked again
after the solver: each constraint and the objective are recomputed from the input tables, and a
failed check is printed next to the solve.

### Examples

The example cases are in the folder `cases/` of the repository. Without a clone, open the
application once (`rno ui`) and press "Load example (Greece)": a copy is written to
`~/rno-workspace/cases/greece`, which the commands below can use as `--case`.

```bash
# check the Greek case
rno validate --case cases/greece

# base case for p = 2 to 5
rno run --case cases/greece --p 2 3 4 5

# base case and all 16 scenarios, with the second-best layout of every solve
rno run --case cases/greece --scenarios all --p 2 3 4 5 --second-best --out results

# two scenarios only, p = 2
rno run --case cases/greece --scenarios SC06,SC15 --p 2

# with an investment limit of 35 million
rno run --case cases/greece --p 2 3 --budget 35000000
```

Output on screen, one line per solve, and the second-best layout under it when asked for:

```
scenario    p  status        total EUR/yr  investment EUR  open sites
---------------------------------------------------------------------
BASE        2  optimal         19,180,728      37,300,574  S20:Z100 S28:Z100
BASE        3  optimal         18,292,316      34,368,491  S05:Z75 S07:Z25 S28:Z100
```

An infeasible solve is a result, not an error; its cause is printed instead of the sites, for
example `capacity (7): p x u x max K = 2 x 1 x 100,000 = 200,000 t < total demand 211,871 t`.

## What is written

```
<out>/
    <date>_<scenario>_p<p>/      one folder per solve
        solution.json            status, costs, open sites, assignment, checks, LP bound, second-best layout
        open_sites.csv           site, size, capacity, inflow, fill, fixed cost, investment
        assignment.csv           node, site, demand, distance, ship, tolls and fares, fuel and CO2, C^A
        costs.csv                fixed, tolls and fares, fuel and CO2, total
        solver.log               HiGHS log
        run_meta.json            versions, SHA-256 of the inputs, options, time, gap
    <date>_summary.csv           one row per solve, with stability against the base
```

Existing folders are never overwritten (`_2`, `_3`, ... is added). See [data_flow.md](data_flow.md)
for the whole chain from inputs to results.

## Road routes (`rno routes`)

Routes only change the maps; costs always use `distance_km` of `road.csv`. The command sends the
coordinates of nodes, sites and ports to the OSRM server (by default the public demonstration
server, at most one request per second) and writes `routes.geojson` and a cache next to it, so a
second run sends nothing already fetched. For many cases, run your own OSRM server and pass
`--server http://localhost:5000 --pause 0`. Route data © OpenStreetMap contributors (ODbL).

## Exit codes

| Code | Meaning |
|---|---|
| 0 | done |
| 1 | the case has errors (validate, run) |
| 2 | wrong options or a missing file |
| 3 | `run`: all solves written, but the independent check of at least one solution failed (see its `solution.json`) |
