# Greece — example case

Collection points of separately collected packaging waste in Greece (39 nodes: municipalities and island groups), 28 candidate sites in industrial areas, 4 facility sizes (25, 50, 75, 100 thousand t/year), road distances and tolls for every node–site pair, and ferry legs for island nodes. Total demand 176,559 t/year (2023). Prices in 2025 euros, without VAT.

The files are an unchanged copy of the inputs used in the article; `SHA256SUMS` lists their hashes. `sources.csv` lists the sources with links; third-party documents are not redistributed.

## Price years

Money amounts keep the price year of their source and are converted to 2025 with `price_index.csv` (Eurostat HICP, Greece, all items, 2025 = 100; source S34): investments 2012, sea fares 2018, operating costs 2025, tolls 2026 (2026 tariffs without VAT). The 2025 and earlier values are annual averages (prc_hicp_ainr). **The 2026 value (103.95) is the average of the monthly index January–November 2026 (prc_hicp_minr)**, because the annual average of 2026 was not yet published when the data were collected (03/12/2026); it only converts the tolls (factor 100 ÷ 103.95 = 0.962).

## Maps only

`ports.csv` gives the 11 ports of the ferry legs. Its coordinates are approximate (port areas of the islands) and are used only to draw the maps of the application; costs use the fares of `sea_legs.csv`. Road routes for the maps are not included (11.6 MB): make them with `rno routes --case cases/greece` or the button on the Road network page.

## Attribution

- Road distances: computed with OSRM on OpenStreetMap data. © OpenStreetMap contributors, ODbL 1.0 (`road.csv`).
- Regional collection quantities: Hellenic Recovery Recycling Corporation (HERRCo, ΕΕΑΑ), 2023 data; only the 13 regional values and the derived node demands are included.
- Facility sizes, investment and staffing: Cimpan et al. (2016), J. Clean. Prod. 112, converted to Greek prices.

Other data and tables: CC BY 4.0 (see `LICENSE-DATA.md` at the repository root).
