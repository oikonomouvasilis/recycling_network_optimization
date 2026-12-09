"""T6: the package knows nothing about any country (decision D7)."""
import re

GREEK = re.compile(r"[Ͱ-Ͽἀ-῿]")
# Codes of the Greek case that must not appear in code: node/site/leg ids and port codes.
CODES = re.compile(r"\b(N\d{2}|S\d{2}|L_[A-Z]{3}|PIR|HER|SOU|IGO|KYL|MJT|CHI|RHO|KOS|CFU|ZTH|SC\d{2})\b")
WORDS = re.compile(r"(?i)\b(greece|greek|hellenic|herrco|eeaa|crete|heraklion|piraeus|athens)\b")


def test_t6_no_country_specifics_in_src(root):
    bad = []
    for path in sorted((root / "src").rglob("*")):
        if not path.is_file() or path.suffix not in {".py", ".txt", ".json", ".yaml", ".toml", ".md"}:
            continue
        for no, line in enumerate(path.read_text(encoding="utf-8").splitlines(), 1):
            if GREEK.search(line) or CODES.search(line) or WORDS.search(line):
                bad.append(f"{path.relative_to(root)}:{no}: {line.strip()}")
    assert not bad, "\n".join(bad)
