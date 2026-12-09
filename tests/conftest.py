from pathlib import Path

import pytest

from recycling_network_optimization.io import load_case

ROOT = Path(__file__).resolve().parent.parent


@pytest.fixture(scope="session")
def root() -> Path:
    return ROOT


@pytest.fixture(scope="session")
def greece():
    return load_case(ROOT / "cases" / "greece")


@pytest.fixture()
def toy():
    return load_case(ROOT / "cases" / "toy")
