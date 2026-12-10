"""Small, synthetic tests for private handoff verification."""
from pathlib import Path
import json
import sys
import tempfile
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'tools'))
import transfer_manifest as tm


class TransferManifestTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name).resolve()
        self.manifest = self.root / 'context/TRANSFER_MANIFEST.json'
        self.manifest.parent.mkdir()

    def put(self, relative, content=b'fixture'):
        p = self.root / relative
        p.parent.mkdir(parents=True, exist_ok=True)
        p.write_bytes(content)
        return p

    def test_inventory_excludes_credentials_caches_runtime_and_itself(self):
        for name in ['.git/config', '.build-cache/example', 'handoff/bundle.zip',
                     'arc-hackathon/arc-hackathon/lbw.sqlite', 'logs/runtime/current.json',
                     '.env', '.pi/auth.json', 'nested/credentials.json', 'node_modules/example',
                     'explorer/__pycache__/cached.pyc', 'context/TRANSFER_MANIFEST.json']:
            self.put(name)
        keep = self.put('context/PROJECT_STATE.md')
        self.assertEqual(list(tm.eligible_files(self.root, self.manifest)), [keep])

    def test_hash_verification_detects_changes_and_missing_files(self):
        p = self.put('data/fixture.bin', b'value1')
        entry = {'path': 'data/fixture.bin', 'bytes': 6, 'sha256': tm.sha256(p)}
        self.manifest.write_text(json.dumps({'files': [entry]}))
        self.assertEqual(tm.verify(self.root, self.manifest), (1, []))
        p.write_bytes(b'value2')
        self.assertIn('Hash differs', tm.verify(self.root, self.manifest)[1][0])
        p.unlink()
        self.assertIn('Missing', tm.verify(self.root, self.manifest)[1][0])

    def test_manifest_cannot_traverse_outside_project(self):
        self.manifest.write_text(json.dumps({'files': [{'path': '../outside.bin', 'bytes': 0, 'sha256': ''}]}))
        self.assertIn('Unsafe path', tm.verify(self.root, self.manifest)[1][0])


if __name__ == '__main__':
    unittest.main()
