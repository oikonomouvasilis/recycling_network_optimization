# recycling_network_optimization

Open-source tool for the **capacitated, single-assignment location of recycling sorting centres
with discrete facility sizes and a fixed number of facilities _p_**, formulated as a MILP and
solved with [HiGHS](https://highs.dev). Country-agnostic: every location, route, fare and price
is an input file. Greece is the first worked case (`cases/greece/`).

> Status: under development. Not yet released.

## Planned layout

```
src/recycling_network_optimization/   io, prices, prep, model, scenarios, report, cli
cases/greece/                         Greek case inputs + source notes
cases/toy/                            small synthetic case with a known optimum
reference/                            independently computed cost tables used by tests
tests/                                pytest
docs/                                 user guide, input schema, building a new country case
```

## Licences

Code: MIT (`LICENSE`). Data: CC BY 4.0; road distances ODbL (© OpenStreetMap contributors).
See `LICENSE-DATA.md`.

## Citation

See `CITATION.cff`. A Zenodo DOI will be added with the first release.
