import json
import os
import tempfile
import unittest
from pathlib import Path
from subprocess import CompletedProcess
from unittest.mock import patch
from zipfile import ZipFile

import prepare_site


class DesktopPackageTest(unittest.TestCase):
    def test_stable_zip_excludes_local_picture_and_unchecked_tiles(self):
        with tempfile.TemporaryDirectory() as name:
            root = Path(name)
            assets = {
                "index.html": '<head></head><script id="atlas-app-script"></script>',
                "data/history.js": "window.HISTORY={\"periods\":[]};",
                **dict.fromkeys(("integration.css", "terrain.html", "terrain-style.css", "js/atlas_boot.js",
                                 "js/app.js", "battles/changshe.html", "topics/index.html",
                                 "data/tiles/period-admin.js", "battles/changshe-conference.local.png"), "fixture"),
            }
            tiles = root / "assets/tang-741-tiles"
            tiles.mkdir(parents=True)
            (tiles / "manifest.json").write_text("{}", encoding="utf-8")
            for name, body in assets.items():
                path = root / name
                path.parent.mkdir(parents=True, exist_ok=True)
                path.write_text(body, encoding="utf-8")
            first, second = root / "first.zip", root / "second.zip"
            failed = CompletedProcess([], 1, stdout="", stderr="stale or incomplete manifest")
            with (
                patch.object(prepare_site, "ROOT", root),
                patch.object(prepare_site, "startup_snapshot", return_value=""),
                patch.object(prepare_site.subprocess, "run", return_value=failed) as check,
            ):
                prepare_site.main(first)
                for name in assets:
                    os.utime(root / name, (1_100_000_000, 1_100_000_000))
                prepare_site.main(second)
            self.assertEqual(check.call_args.args[0][-1], "--check")
            self.assertEqual(first.read_bytes(), second.read_bytes())
            self.assertEqual(first.with_suffix(".id").read_bytes(), second.with_suffix(".id").read_bytes())
            with ZipFile(first) as bundle:
                self.assertNotIn("battles/changshe-conference.local.png", bundle.namelist())
                self.assertNotIn("assets/tang-741-tiles/manifest.json", bundle.namelist())
                self.assertIn(b'data-tang-tiles="absent"', bundle.read("index.html"))

    def test_checked_tile_inventory_for_both_layouts(self):
        with tempfile.TemporaryDirectory() as name:
            root = Path(name)
            tiles = root / "assets/tang-741-tiles"
            tiles.mkdir(parents=True)
            manifest = tiles / "manifest.json"
            checked = CompletedProcess([], 0, stdout="", stderr="")
            with patch.object(prepare_site, "ROOT", root), patch.object(prepare_site.subprocess, "run", return_value=checked):
                for directory in ("", "v-a1b2c3d4a1b2c3d4"):
                    with self.subTest(directory=directory):
                        manifest.write_text(json.dumps({"directory": directory, "files": {"base.png": {}}}),
                                            encoding="utf-8")
                        self.assertEqual(prepare_site.checked_tang_tiles(), [manifest, tiles / directory / "base.png"])


if __name__ == "__main__":
    unittest.main()
