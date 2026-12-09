"""Example cases shipped with the package (copies of the repository's ``cases/``)."""

from __future__ import annotations

from pathlib import Path

_PACKAGED = Path(__file__).resolve().parent / "examples"
_SOURCE = Path(__file__).resolve().parents[2] / "cases"   # editable install / source checkout


def examples_dir() -> Path:
    for d in (_PACKAGED, _SOURCE):
        if d.is_dir() and any((p / "config.yaml").exists() for p in d.iterdir() if p.is_dir()):
            return d
    raise FileNotFoundError("example cases not found")


def list_examples() -> list[str]:
    d = examples_dir()
    return sorted(p.name for p in d.iterdir() if (p / "config.yaml").exists())


def example_path(name: str) -> Path:
    if name not in list_examples():
        raise KeyError(f"unknown example {name}")
    return examples_dir() / name
