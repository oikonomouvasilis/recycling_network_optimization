import json

import pandas as pd

from recycling_network_optimization.cli import main


def test_validate(root, capsys):
    assert main(["validate", "--case", str(root / "cases" / "toy")]) == 0
    assert "VALID" in capsys.readouterr().out


def test_validate_invalid(tmp_path, toy, capsys):
    from recycling_network_optimization.io import save_case
    toy.nodes.loc[1, "node_id"] = "A"
    save_case(toy, tmp_path)
    assert main(["validate", "--case", str(tmp_path)]) == 1
    assert main(["run", "--case", str(tmp_path), "--out", str(tmp_path / "out")]) == 1
    assert not (tmp_path / "out").exists()


def test_run_writes_folders(root, tmp_path):
    out = tmp_path / "runs"
    assert main(["run", "--case", str(root / "cases" / "toy"), "--scenarios", "all", "--out", str(out)]) == 0
    folders = sorted(p.name for p in out.iterdir() if p.is_dir())
    assert len(folders) == 8                                    # (BASE + 3 scenarios) x p = 1, 2
    run = next(p for p in out.iterdir() if p.name.endswith("_BASE_p2"))
    for name in ("solution.json", "open_sites.csv", "assignment.csv", "costs.csv", "solver.log", "run_meta.json"):
        assert (run / name).exists(), name
    sol = json.loads((run / "solution.json").read_text(encoding="utf-8"))
    assert sol["status"] == "optimal" and len(sol["open_sites"]) == 2
    costs = pd.read_csv(run / "costs.csv").set_index("component")["eur_per_year"]
    assert abs(costs["total_eur"] - sol["objective_eur"]) < 1e-6 * sol["objective_eur"]
    meta = json.loads((run / "run_meta.json").read_text(encoding="utf-8"))
    assert meta["highs"] and len(meta["inputs_sha256"]["combined"]) == 64
    summary = pd.read_csv(next(out.glob("*_summary.csv")))
    assert len(summary) == 8 and (out / summary.folder[0]).is_dir()
    base = summary[summary.scenario == "BASE"]
    assert base["stability"].eq(1.0).all() and base["same_layout"].all() and base["changed_assignments"].eq(0).all()
    feasible = summary[summary.status == "optimal"]
    assert feasible["changed_assignments"].notna().all()
    # T2 raises demand by 50%: p = 1 is infeasible by capacity (19,500 > 15,000 t)
    t2 = summary[(summary.scenario == "T2") & (summary.p == 1)].iloc[0]
    assert t2.status == "infeasible" and t2.cause.startswith("capacity (7)")
    infeasible = out / t2.folder
    assert sorted(p.name for p in infeasible.iterdir()) == ["run_meta.json", "solution.json"]


def test_run_never_overwrites(root, tmp_path):
    args = ["run", "--case", str(root / "cases" / "toy"), "--p", "1", "--out", str(tmp_path)]
    assert main(args) == 0 and main(args) == 0
    names = sorted(p.name for p in tmp_path.iterdir())
    assert any(n.endswith("_BASE_p1_2") for n in names)
    assert any(n.endswith("_summary_2.csv") for n in names)


def test_budget_option(root, tmp_path):
    assert main(["run", "--case", str(root / "cases" / "toy"), "--p", "1", "--budget", "1000000",
                 "--out", str(tmp_path)]) == 0
    s = pd.read_csv(next(tmp_path.glob("*_summary.csv")))
    assert s.status[0] == "infeasible" and s.cause[0].startswith("budget (9)")


def test_unknown_scenario(root, tmp_path, capsys):
    assert main(["run", "--case", str(root / "cases" / "toy"), "--scenarios", "NOPE", "--out", str(tmp_path)]) == 2
    assert "unknown scenarios" in capsys.readouterr().err
