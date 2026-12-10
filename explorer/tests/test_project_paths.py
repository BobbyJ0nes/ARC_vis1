"""Portable data-path tests; never open or modify the real databases."""
from pathlib import Path
import os
import sys
import tempfile
import unittest
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import project_paths


class ProjectPathTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        self.patch_root = mock.patch.object(project_paths, 'PROJECT_ROOT', self.root)
        self.patch_root.start()
        self.addCleanup(self.patch_root.stop)
        self.patch_env = mock.patch.dict(os.environ)
        self.patch_env.start()
        self.addCleanup(self.patch_env.stop)
        os.environ.pop('ARC_DATA_DIR', None)

    def dataset(self, relative):
        folder = self.root / relative
        folder.mkdir(parents=True)
        for name in ('catches.sqlite', 'lbw.sqlite'):
            (folder / name).write_bytes(b'path-discovery fixture, not a database')
        return folder

    def test_missing_data_returns_canonical_without_creating_it(self):
        path = project_paths.training_data_dir()
        self.assertEqual(path, self.root / 'data/training')
        self.assertFalse(path.exists())

    def test_canonical_is_preferred_over_legacy(self):
        self.dataset('arc-hackathon/arc-hackathon')
        expected = self.dataset('data/training')
        self.assertEqual(project_paths.training_data_dir(), expected)

    def test_nested_legacy_extraction_supported(self):
        expected = self.dataset('arc-hackathon/arc-hackathon')
        self.assertEqual(project_paths.training_data_dir(), expected)

    def test_single_wrapper_legacy_extraction_supported(self):
        expected = self.dataset('arc-hackathon')
        self.assertEqual(project_paths.training_data_dir(), expected)

    def test_partial_canonical_does_not_hide_complete_legacy(self):
        partial = self.root / 'data/training'
        partial.mkdir(parents=True)
        (partial / 'catches.sqlite').write_bytes(b'fixture')
        expected = self.dataset('arc-hackathon/arc-hackathon')
        self.assertEqual(project_paths.training_data_dir(), expected)

    def test_environment_override_wins(self):
        self.dataset('data/training')
        expected = self.dataset('somewhere-else')
        os.environ['ARC_DATA_DIR'] = str(expected)
        self.assertEqual(project_paths.training_data_dir(), expected.resolve())

    def test_missing_explicit_override_is_not_silently_replaced(self):
        self.dataset('data/training')
        expected = self.root / 'not-yet-transferred'
        os.environ['ARC_DATA_DIR'] = str(expected)
        self.assertEqual(project_paths.training_data_dir(), expected.resolve())
        self.assertFalse(expected.exists())


if __name__ == '__main__':
    unittest.main()
