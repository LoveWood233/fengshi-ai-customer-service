"""本机版打包和模型进程配置。无模型、无网络。"""
import json
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch
from zipfile import ZipFile

import qiyu_extension_local as local


class LocalExtensionTests(unittest.TestCase):
    def test_process_config(self):
        with patch.dict("os.environ", {"OLLAMA_ORIGINS": "*", "OLLAMA_HOST": "0.0.0.0"}):
            env = local.local_env(local.EXTENSION_ID)
        self.assertEqual(env["OLLAMA_NO_CLOUD"], "1")
        self.assertEqual(env["OLLAMA_HOST"], "127.0.0.1:11439")
        self.assertEqual(env["OLLAMA_ORIGINS"], "chrome-extension://" + local.EXTENSION_ID)
        for bad in ["*", "a" * 31, "A" * 32, "a" * 32 + ",*"]:
            with self.assertRaises(ValueError):
                local.local_env(bad)

    def test_local_build(self):
        with TemporaryDirectory() as temp, patch.object(local, "ROOT", Path(temp)), patch("builtins.print"):
            local.pack()
            archive, = Path(temp, "dist").glob("*.zip")
            with ZipFile(archive) as bundle:
                self.assertIsNone(bundle.testzip())
                files = set(bundle.namelist())
                expected = {p.name for p in local.SOURCE.iterdir()
                            if p.suffix in (".js", ".html", ".css")}
                self.assertEqual(files, expected | {"manifest.json"})
                manifest = json.loads(bundle.read("manifest.json"))
                self.assertEqual(manifest["key"], local.PUBLIC_KEY)
                self.assertEqual(manifest["host_permissions"], ["http://127.0.0.1/*"])
                self.assertEqual(manifest["optional_host_permissions"], ["https://*/*"])
                self.assertNotIn("content_scripts", manifest)
                ai = bundle.read("local-ai.js").decode()
                self.assertIn("http://" + local.HOST + "/api/chat", ai)
                self.assertIn(local.MODEL, ai)
