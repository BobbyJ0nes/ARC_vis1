#!/usr/bin/env python3
"""Inventory/verify a full private ARC handoff without copying credentials.

Run from any directory:
  python explorer/tools/transfer_manifest.py --create
  python explorer/tools/transfer_manifest.py --verify
  python explorer/tools/transfer_manifest.py --verify --quick  # size-only check

The manifest is private context, not part of the public GitHub repository.
"""
from __future__ import annotations
import argparse
import datetime
import hashlib
import json
import os
from pathlib import Path
import subprocess
import sys

ROOT = Path(__file__).resolve().parents[2]
DEFAULT_MANIFEST = ROOT / 'context/TRANSFER_MANIFEST.json'
EXCLUDED_ROOTS = {'.git', '.build-cache', 'handoff', 'arc-hackathon'}
EXCLUDED_DIR_NAMES = {'__pycache__', 'node_modules', '.venv', 'venv', '.pi', '.ssh'}
EXCLUDED_PREFIXES = ('logs/runtime/',)
REQUIRED = (
    'AGENTS.md', 'START_HERE.md', 'context/INDEX.md',
    'data/training/catches.sqlite', 'data/training/lbw.sqlite',
    'data/archives/arc-hackathon.zip', 'data/archives/arc-hackathon-test.zip',
    'logs/conversations/2026-12-10_arc_fieldnotes_main.md',
    'logs/conversations/2026-12-10_parallel_csv_and_lbw.md',
)


def sha256(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open('rb') as stream:
        for block in iter(lambda: stream.read(1024 * 1024), b''):
            digest.update(block)
    return digest.hexdigest()


def eligible_files(root: Path, manifest: Path):
    for folder, dirs, names in os.walk(root, followlinks=False):
        base = Path(folder)
        dirs[:] = [name for name in dirs
                   if name not in EXCLUDED_DIR_NAMES
                   and not (base == root and name in EXCLUDED_ROOTS)
                   and not (base / name).is_symlink()
                   and not ((base / name).relative_to(root).as_posix() + '/').startswith(EXCLUDED_PREFIXES)]
        for name in sorted(names):
            path = base / name
            if path == manifest or path.is_symlink():
                continue
            if name.startswith('.env') or name in {'auth.json', 'credentials.json'}:
                continue
            if path.suffix.lower() in {'.pyc', '.pyo', '.pem', '.key'}:
                continue
            yield path


def category(relative: str) -> str:
    top = relative.split('/')[0]
    if top == 'docs': return 'public-site'
    if top == 'explorer' or top in {'AGENTS.md', 'README.md', '.gitignore', '.gitattributes'}:
        return 'public-source'
    if top == 'data': return 'private-data'
    if top == 'references': return 'private-reference'
    if top in {'context', 'logs'} or relative == 'START_HERE.md': return 'private-context-and-history'
    if top == 'analysis': return 'private-analysis'
    if top == 'artifacts': return 'private-validation'
    return 'other-local'


def create(root: Path, manifest: Path) -> dict:
    missing = [name for name in REQUIRED if not (root / name).is_file()]
    if missing:
        raise ValueError('Not a complete handoff; missing: ' + ', '.join(missing))
    entries = []
    groups = {}
    for i, path in enumerate(sorted(eligible_files(root, manifest)), 1):
        relative = path.relative_to(root).as_posix()
        size = path.stat().st_size
        group = category(relative)
        entries.append({'path': relative, 'bytes': size, 'sha256': sha256(path), 'group': group})
        item = groups.setdefault(group, {'files': 0, 'bytes': 0})
        item['files'] += 1; item['bytes'] += size
        if i % 100 == 0: print(f'Hashed {i} files...', flush=True)
    try:
        commit = subprocess.check_output(['git', 'rev-parse', 'HEAD'], cwd=root, text=True, stderr=subprocess.DEVNULL).strip()
    except (OSError, subprocess.SubprocessError):
        commit = None
    result = {
        'schemaVersion': 1,
        'createdUTC': datetime.datetime.now(datetime.timezone.utc).isoformat(),
        'gitCommitAtCreation': commit,
        'note': 'Private full-workspace inventory. Hashing the held-out archive does not inspect its labels. Do not publish this manifest or assume a public Git clone contains these files.',
        'excludedRoots': sorted(EXCLUDED_ROOTS),
        'excludedDirectories': sorted(EXCLUDED_DIR_NAMES),
        'excludedPrefixes': list(EXCLUDED_PREFIXES),
        'totalFiles': len(entries), 'totalBytes': sum(e['bytes'] for e in entries),
        'groups': groups, 'files': entries,
    }
    manifest.parent.mkdir(parents=True, exist_ok=True)
    manifest.write_text(json.dumps(result, indent=2) + '\n', encoding='utf-8')
    return result


def verify(root: Path, manifest: Path, quick: bool = False) -> tuple[int, list[str]]:
    data = json.loads(manifest.read_text(encoding='utf-8'))
    problems = []
    entries = data['files']
    for i, entry in enumerate(entries, 1):
        path = (root / entry['path']).resolve()
        if not path.is_relative_to(root):
            problems.append(f"Unsafe path in manifest: {entry['path']}")
        elif not path.is_file():
            problems.append(f"Missing: {entry['path']}")
        elif path.stat().st_size != entry['bytes']:
            problems.append(f"Size differs: {entry['path']}")
        elif not quick and sha256(path) != entry['sha256']:
            problems.append(f"Hash differs: {entry['path']}")
        if i % 100 == 0: print(f'Checked {i}/{len(entries)} files...', flush=True)
    return len(entries), problems


def main(argv=None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument('--create', action='store_true')
    mode.add_argument('--verify', action='store_true')
    parser.add_argument('--quick', action='store_true', help='verify sizes only, not file contents')
    parser.add_argument('--root', type=Path, default=ROOT)
    parser.add_argument('--manifest', type=Path)
    args = parser.parse_args(argv)
    root = args.root.resolve()
    manifest = (args.manifest or root / 'context/TRANSFER_MANIFEST.json').resolve()
    try:
        if args.create:
            result = create(root, manifest)
            print(f"Created {manifest}: {result['totalFiles']} files, {result['totalBytes'] / 2**30:.2f} GiB (excluding Git/cache/runtime).")
            return 0
        if not manifest.is_file():
            print('No private transfer manifest. Copy the full handoff/context from the original machine first.', file=sys.stderr)
            return 2
        count, problems = verify(root, manifest, args.quick)
        if problems:
            for problem in problems[:50]: print(problem)
            print(f'{len(problems)} mismatches across {count} files. A context-only bundle does not include the original data.')
            return 1
        print(f"PASS: {count} files match {'sizes only' if args.quick else 'sizes and SHA-256 hashes'}.")
        return 0
    except (OSError, ValueError, KeyError) as error:
        print(f'Handoff check failed: {error}', file=sys.stderr)
        return 2


if __name__ == '__main__':
    raise SystemExit(main())
