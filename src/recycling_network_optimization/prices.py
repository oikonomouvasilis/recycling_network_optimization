"""Conversion of money amounts to the base price year.

value_base = value * index(base_year) / index(price_year)

The index may be on any scale: only ratios are used.
"""

from __future__ import annotations

import pandas as pd


class PriceIndexError(KeyError):
    """A price year (or the base year) has no index value."""


class PriceIndex:
    """The price index of a case (price_index.csv) and its base year (config base_price_year)."""

    def __init__(self, table: pd.DataFrame | None, base_year: int):
        self.base_year = int(base_year)
        self._idx: dict[int, float] = {}
        if table is not None:
            self._idx = {int(y): float(v) for y, v in zip(table["year"], table["index"])}

    def has(self, year: int) -> bool:
        """True if amounts of ``year`` can be converted (always for the base year without an index)."""
        year = int(year)
        return year == self.base_year and not self._idx or year in self._idx

    def factor(self, year: int) -> float:
        """Multiplier that converts an amount of ``year`` to base-year prices."""
        year = int(year)
        if year == self.base_year:                          # amounts already in base-year prices
            return 1.0
        try:
            return self._idx[self.base_year] / self._idx[year]
        except KeyError as exc:
            raise PriceIndexError(
                f"no price index value for year {exc.args[0]} (base year {self.base_year})") from None

    def to_base(self, values: pd.Series, years: pd.Series) -> pd.Series:
        """Element-wise conversion of ``values`` given in ``years`` to base-year prices."""
        factors = years.astype(int).map(self.factor)
        return values.astype(float) * factors
