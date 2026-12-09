"""P1-P4 and price conversion on hand-checked values."""
import math

import pytest

from recycling_network_optimization.prep import crf, prepare, trips
from recycling_network_optimization.prices import PriceIndex, PriceIndexError


def test_crf():
    assert crf(0.04, 20) == pytest.approx(0.0735817, abs=1e-7)
    assert crf(0.0, 10) == 0.1
    with pytest.raises(ValueError):
        crf(0.05, 0)


def test_trips_ceiling():
    assert trips(3000, 10) == 300
    assert trips(3000.0000000001, 10) == 300
    assert trips(3001, 10) == 301


def test_price_index_any_scale(toy):
    idx = toy.index()
    assert idx.factor(2025) == 1.0
    assert idx.factor(2020) == pytest.approx(1.25)
    with pytest.raises(PriceIndexError):
        idx.factor(2019)
    assert PriceIndex(None, 2025).factor(2025) == 1.0


def test_fixed_cost_by_hand(toy):
    p = prepare(toy)
    ann = 1.25 * (1_500_000 * crf(0.05, 15) + 200_000 * crf(0.05, 30))
    assert p.sizes.at["SMALL", "annual_capex_eur"] == pytest.approx(ann, rel=1e-12)
    # S1: config rent 4; S2: own rent 3.5
    assert p.fixed.at["S1", "SMALL"] == pytest.approx(ann + 400_000 + 12 * 800 * 4, rel=1e-12)
    assert p.fixed.at["S2", "SMALL"] == pytest.approx(ann + 400_000 + 12 * 800 * 3.5, rel=1e-12)


def test_assignment_cost_by_hand(toy):
    p = prepare(toy)
    r = p.pairs.set_index(["node_id", "site_id"])
    assert ("A", "S3") not in r.index and len(r) == 14
    # road only: node B to S1
    row = toy.road[(toy.road.node_id == "B") & (toy.road.site_id == "S1")].iloc[0]
    W, T, d, tau = 2500, 250, row.distance_km, row.toll_eur_oneway
    L = d / 100 * (2 * T * 20 + (30 - 20) * W / 11)
    assert r.at[("B", "S1"), "L_litres"] == pytest.approx(L, rel=1e-12)
    assert r.at[("B", "S1"), "CA_eur"] == pytest.approx(2 * T * tau + L * (1.5 + 2.64 * 80 / 1000), rel=1e-12)
    # with ferry: node E to S1, fare 120 EUR in 2020 prices
    assert r.at[("E", "S1"), "f"] == pytest.approx(150.0, rel=1e-12)
    assert r.at[("E", "S1"), "sea"] == 1 and r.at[("E", "S3"), "sea"] == 0
    row = toy.road[(toy.road.node_id == "E") & (toy.road.site_id == "S1")].iloc[0]
    assert r.at[("E", "S1"), "tolls_fares_eur"] == pytest.approx(2 * 200 * (row.toll_eur_oneway + 150), rel=1e-12)


def test_no_sea_files(toy):
    toy.sea_legs = toy.sea_paths = None
    p = prepare(toy)
    assert (p.pairs["f"] == 0).all() and (p.pairs["sea"] == 0).all()
    assert not math.isnan(p.pairs["CA_eur"].sum())
