# recycling_network_optimization

Open-source tool for the **capacitated, single-assignment location of recycling sorting centres
with discrete facility sizes and a fixed number of facilities _p_**, formulated as a mixed-integer
linear programme and solved with [HiGHS](https://highs.dev). Country-agnostic: every location,
route, fare and price is an input file. Greece is the first worked case (`cases/greece/`).

Everything runs on your own computer: a command line (`rno`) and a local application in the
browser (`rno ui`), both calling the same solver, so they give the same results.

> Status: under development. Not yet released.

## Install

Python 3.11 or newer; nothing else is needed (the solver and the built application come with the package).

```bash
pip install "recycling_network_optimization @ git+https://github.com/oikonomouvasilis/recycling_network_optimization"
rno ui                                   # the application, at http://127.0.0.1:8765/
rno run --case cases/greece --p 2 3 4 5  # the command line, from a clone of this repository
```

## Documentation

| | |
|---|---|
| [docs/APP_GUIDE.md](docs/APP_GUIDE.md) | the application, step by step |
| [docs/CLI_GUIDE.md](docs/CLI_GUIDE.md) | the command line: every command, option and output |
| [docs/INPUT_FORMAT.md](docs/INPUT_FORMAT.md) | the input files, the model, the checks, and how to build a case for your own country |
| [docs/data_flow.md](docs/data_flow.md) | how information flows from the input files to the results |

## Layout

```
src/recycling_network_optimization/   io, prices, prep, model, scenarios, runner, report, routes, cli
src/recycling_network_optimization/api/   local application: server (FastAPI) and the built interface
frontend/                             source of the interface (React); only needed to change it
cases/greece/                         Greek case inputs + source notes
cases/toy/                            small synthetic case with a known optimum
reference/                            independently computed cost tables used by tests
tests/                                pytest
tools/scale_benchmark.py              solve times on synthetic cases of growing size
docs/                                 guides
```

To change the interface: `cd frontend && npm ci && npm run build` (Node.js 20+); the build is
written to `src/recycling_network_optimization/api/static/`.

## Licences

Code: MIT (`LICENSE`). Data: CC BY 4.0; road distances and routes ODbL (© OpenStreetMap contributors).
See `LICENSE-DATA.md`.

## Citation

See `CITATION.cff`. A Zenodo DOI will be added with the first release.
