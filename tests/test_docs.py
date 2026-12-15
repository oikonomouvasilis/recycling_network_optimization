"""The guides in the application and docs/APP_GUIDE.md say the same; the docs link to existing files."""
import re
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


def test_app_guide_matches_in_app_guides():
    ts = (ROOT / "frontend" / "src" / "guides.ts").read_text(encoding="utf-8")
    doc = (ROOT / "docs" / "APP_GUIDE.md").read_text(encoding="utf-8")
    texts = re.findall(r'^\s+(?:intro: )?"((?:[^"\\]|\\.)+)",?$', ts[ts.index("export const GUIDES"):], re.M)
    assert len(texts) > 30
    missing = [t for t in texts if t not in doc]
    assert not missing, missing


def test_doc_links_exist():
    for md in [ROOT / "README.md", *(ROOT / "docs").glob("*.md")]:
        for target in re.findall(r"\]\(([^)#:]+\.md)\)", md.read_text(encoding="utf-8")):
            assert (md.parent / target).exists(), f"{md.name} -> {target}"
