# Input format, and how to build a case for your own country

A case is one folder with `config.yaml` and a set of CSV files (UTF-8, comma-separated, decimal
point, one header row). The tool knows nothing about any country: every place, distance, fare and
price is in these files. `cases/toy/` is a small complete example; `cases/greece/` is a full one.

The application (`rno ui`) writes the same files, and can import Excel sheets, files with
semicolons and decimal commas, and node × site matrices, then saves them in this form.

## config.yaml

| Key | Required | Unit | Meaning |
|---|---|---|---|
| `case` | no | text | name of the case |
| `base_price_year` | yes | year | every amount is converted to prices of this year |
| `currency` | yes | ISO 4217 | currency of every amount, for example `EUR` |
| `p` | yes | number or list | numbers of facilities to solve, for example `[2, 3, 4, 5]`; each p separately, with exactly p open |
| `utilization` | yes | 0–1 | share u of the nominal capacity that can be used |
| `payload_t` | yes | t | payload per trip Q; trips T_j = ⌈W_j / Q⌉ |
| `payload_max_t` | yes | t | maximum net payload Q^max (full-load fuel use) |
| `fuel_empty_l_100km` | yes | l/100 km | fuel use of the empty truck g^E |
| `fuel_full_l_100km` | yes | l/100 km | fuel use at maximum payload g^L |
| `diesel_eur_l` | yes | currency/l | diesel price C^D |
| `co2_kg_per_l` | yes | kg/l | CO₂ per litre e^D |
| `co2_eur_t` | yes | currency/t | CO₂ price c_CO2 (0 = no CO₂ cost) |
| `discount_rate` | yes | decimal | discount rate r of the capital recovery factor |
| `rent_eur_m2_month` | no | currency/m²/month | default rent ρ for sites without their own |
| `budget_eur` | no | currency | investment limit B, constraint (9); `null` = no limit |
| `recovery_rate` | no | decimal | only for reporting recovered tonnes |
| `price_index_file` | no | file | default `price_index.csv` |
| `notes` | no | key: text | source notes shown in the application |

## Tables

Required: `nodes`, `sites`, `sizes`, `capex`, `road`. Optional: `sea_legs`, `sea_paths`, `ports`,
`price_index`, `scenarios`. Every money column has a `price_year`; it is converted to the base year
with `price_index.csv`: amount × index(base year) ÷ index(price year).

| File | Columns | Notes |
|---|---|---|
| `nodes.csv` | `node_id, name, region, lat, lon, demand_t` | demand W_j in tonnes per year, > 0 |
| `sites.csv` | `site_id, name, lat, lon, rent_eur_m2_month` (+ optional `active`) | empty rent = default rent; `active` = 0 keeps the site out of the model |
| `sizes.csv` | `size_id, capacity_t, opex_eur_year, area_m2, price_year` | capacity K_s in t/year, operating cost C^OP_s per year, area A_s |
| `capex.csv` | `size_id, component, capex_eur, life_years, price_year` | one row per investment component of every size; every size has the same components |
| `road.csv` | `node_id, site_id, distance_km, toll_eur_oneway, price_year` | one row per allowed pair; a pair that is not listed cannot be assigned. For a pair with a ship: road parts only |
| `sea_legs.csv` | `leg_id, port_a, port_b, truck_fare_eur_oneway, price_year` | fare of one truck, one way |
| `sea_paths.csv` | `node_id, site_id, leg_id` | the legs of each pair that needs a ship, in order |
| `ports.csv` | `port_id, name, lat, lon` | for the maps only |
| `price_index.csv` | `year, index` | one value for every price year in use |
| `scenarios.csv` | `scenario_id, parameter, value` (+ optional `description`, `active`) | rows with the same id apply together |
| `routes.geojson` | LineStrings with `node_id`, `site_id`, `part` | road geometry for the maps; made by `rno routes` |

### Scenario parameters

| `parameter` | `value` | Effect |
|---|---|---|
| any key of `config.yaml` | new value | replaces it, for example `diesel_eur_l` = 1.75 |
| `demand_multiplier` | factor | × the demand of every node |
| `sea_fare_multiplier` | factor | × every sea fare |
| `capex_life_years:<component>` | years | life of one investment component |
| `multiplier:<table>.<column>` | factor | × a whole numeric column |
| `file:<table>` | file name | replaces a table with a file of the `scenarios/` folder |

## What the tool computes from them

| | Formula |
|---|---|
| P1 fixed cost of site i with size s | C^f_is = Σ_m CRF(r, N_m) · C^EQ_sm + C^OP_s + 12 · A_s · ρ_i |
| P2 trips of node j | T_j = ⌈W_j / Q⌉ |
| P3 litres of pair (i, j) | L_ij = d_ij / 100 · [2 · T_j · g^E + (g^L − g^E) · W_j / Q^max] |
| P4 assignment cost | C^A_ij = 2 · T_j · (τ_ij + f_ij) + L_ij · (C^D + e^D · c_CO2 / 1000) |

τ_ij is the toll and f_ij the sum of the sea fares of the pair, both one way. The model then
chooses x_is (open site i with size s) and y_ij (assign node j to site i):

```
min  Σ C^f_is x_is + Σ C^A_ij y_ij                       (1)
     Σ_i y_ij = 1                    every node j          (2)
     Σ_s x_is ≤ 1                    every site i          (3)
     Σ x_is = p                                            (4)
     Σ_j W_j y_ij ≤ u Σ_s K_s x_is   every site i          (5)
     y_ij ≤ Σ_s x_is                 every pair            (6)
     Σ u K_s x_is ≥ Σ_j W_j                                (7)
     x, y binary                                           (8)
     Σ I_s x_is ≤ B                  only with budget_eur  (9)
```

## Checks of a case

`rno validate --case <folder>` (or the badge at the top of the application) runs these checks.
An error stops the run; a warning or info does not.

| Check | Level |
|---|---|
| every table has its columns; required config keys present | error |
| ids unique (nodes, sites, sizes); names without leading or trailing spaces | error |
| coordinates within range; demand > 0 | error |
| road: each pair once, known nodes and sites, every node has at least one allowed site | error |
| road: distance > 0, tolls ≥ 0, distance not shorter than the straight line | error |
| road: distance at most 3 × the straight line (pairs without ship) | warning |
| sea: every leg exists, pairs exist in road | error |
| sea: every leg used, multi-leg paths share ports, ports known | warning |
| every price year has an index value | error |
| capex: same components for every size, one life per component | error |
| sizes: capacity and area > 0, operating cost ≥ 0; rent for every active site | error |
| every node fits the largest size; p between 1 and the number of active sites | error |
| base case: p · u · max K ≥ total demand | info |
| payload ≤ maximum payload; fuel full ≥ fuel empty > 0; scenario parameters recognised | error |

## Building a case for your own country

1. Start from a copy of `cases/toy/` (or press "New case" in the application).
2. **Nodes.** One row per collection area (municipality, district) with its centroid and its
   recyclables in tonnes per year. Keep the source of every value in `sources.csv`.
3. **Sites.** The places where a sorting centre may be built (industrial areas, land of the
   authority), with rent per m² and month if known.
4. **Sizes and capex.** Two to five sizes from offers or the literature, each with the same
   investment components (for example equipment and building works) and their life in years.
5. **Road.** Distances and tolls for every node–site pair you allow. An OSRM server gives road
   distances; tolls come from the operators. Leave out pairs that make no sense; they cannot be chosen.
6. **Ships, if any.** Legs with the truck fare, and the legs of each pair that needs them.
7. **Prices.** Write the price year of every amount and give `price_index.csv` (for example the
   national HICP) for every year in use.
8. **Settings.** Base year, currency, p, utilization, truck and fuel values, discount rate.
9. Run `rno validate --case <folder>` until it reports `VALID`, then `rno run --case <folder>`.

Road data from OpenStreetMap is licensed under ODbL: credit "© OpenStreetMap contributors" wherever
you publish distances or routes derived from it.
