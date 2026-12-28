"""发行白名单与现场访问凭据隔离，全部使用虚构配置。"""
import json
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch
from zipfile import ZipFile

import qiyu_extension_local as local


class LocalExtensionTests(unittest.TestCase):
    def test_site_build(self):
        tenant = "demo.servehub.aiconn.com"
        with TemporaryDirectory() as temp, patch.object(local, "ROOT", Path(temp)), patch("builtins.print"):
            conf = local.ROOT / ".qiyu"
            conf.mkdir()
            (conf / "mmoexp-site.local.json").write_text(json.dumps({"tenant":tenant,"access":"x"*48}))
            endpoint = conf / "mmoexp-origin.local.txt"
            with self.assertRaises(SystemExit):
                local.pack_site(tenant)
            for bad in ["http://support.example.invalid", "https://*.example.invalid",
                        "https://user@demo.invalid", "https://demo.invalid/api", "https://demo.invalid#test"]:
                endpoint.write_text(bad)
                with self.assertRaises(SystemExit):
                    local.pack_site(tenant)
            endpoint.write_text("https://support.example.invalid")
            with self.assertRaises(SystemExit):
                local.pack_site("other.servehub.aiconn.com")
            local.pack_site(tenant)
            folder, = (local.ROOT / "dist").iterdir()
            manifest = json.loads((folder / "manifest.json").read_text(encoding="utf8"))
            self.assertEqual(manifest["host_permissions"], ["https://*.servehub.aiconn.com/*", "https://support.example.invalid/*"])
            self.assertEqual(manifest["background"]["service_worker"], "site-worker.js")
            self.assertEqual(manifest["name"], "丰实七鱼客服助手")
            self.assertIn("现场版", manifest["description"])
            self.assertIn("feedback.js", local.FILES)
            self.assertTrue({"order-rules.js", "order-settings.js"} <= set(local.FILES))
            worker = (folder / "site-worker.js").read_text(encoding="utf-8")
            self.assertIn("'feedback.js','datacenter.js'", worker)
            self.assertIn('"serviceOrigin": "https://support.example.invalid"', worker)
            self.assertNotIn("optional_host_permissions", manifest)
            for path in folder.iterdir():
                content = path.read_text(encoding="utf8")
                self.assertEqual("x"*48 in content, path.name == "site-worker.js")
                for retired in ("admin-api.p2pah.cn", "X-Dc-Secret", "11439/api/chat", "18770/cs"):
                    self.assertNotIn(retired, content)
            with self.assertRaises(SystemExit):
                local.pack_site(tenant)

    def test_local_build(self):
        with TemporaryDirectory() as temp, patch.object(local, "ROOT", Path(temp)), patch("builtins.print"):
            local.pack()
            archive, = Path(temp, "dist").glob("*.zip")
            original = archive.read_bytes()
            local.pack()
            self.assertEqual(archive.read_bytes(), original)
            with ZipFile(archive) as bundle:
                self.assertIsNone(bundle.testzip())
                files = set(bundle.namelist())
                self.assertEqual(files, set(local.FILES) | {"manifest.json"})
                for retired in ("local-ai.js","device.js","translator.js","translation-settings.js",
                                "business.js","mmoexp.js","site-worker.js","datacenter.js"):
                    self.assertNotIn(retired, files)
                manifest = json.loads(bundle.read("manifest.json"))
                self.assertEqual(manifest["key"], local.PUBLIC_KEY)
                self.assertEqual(manifest["name"], "丰实七鱼客服助手")
                self.assertEqual(manifest["host_permissions"], ["https://*.servehub.aiconn.com/*"])
                self.assertNotIn("optional_host_permissions", manifest)
                self.assertNotIn("content_scripts", manifest)
