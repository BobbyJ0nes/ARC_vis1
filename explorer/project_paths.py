"""Portable locations shared by the local API, exporter and analysis scripts."""
from pathlib import Path
import os

PROJECT_ROOT = Path(__file__).resolve().parent.parent


def training_data_dir() -> Path:
    """Use ARC_DATA_DIR, the organised location, or a legacy extraction.

    No directory or database is created here. A missing dataset resolves to the
    canonical path so callers fail clearly rather than creating an empty SQLite.
    """
    override = os.environ.get("ARC_DATA_DIR")
    if override:
        return Path(override).expanduser().resolve()
    candidates = [
        PROJECT_ROOT / "data" / "training",
        PROJECT_ROOT / "arc-hackathon" / "arc-hackathon",
        PROJECT_ROOT / "arc-hackathon",
    ]
    for directory in candidates:
        if all((directory / name).is_file() for name in ("catches.sqlite", "lbw.sqlite")):
            return directory
    return candidates[0]
