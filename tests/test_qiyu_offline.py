"""离线工作台的打包测试。只解析文本，不打开页面或执行脚本。"""
from html.parser import HTMLParser
from pathlib import Path
import re
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

import qiyu_offline as offline


class Markup(HTMLParser):
    def __init__(self, html):
        super().__init__()
        self.tags = []
        self.feed(html)
        self.close()

    def handle_starttag(self, tag, attrs):
        self.tags.append((tag, dict(attrs)))


class OfflineTests(unittest.TestCase):
    def test_only_workbench_assets_are_embedded(self):
        self.assertEqual(offline.ROOT, Path(__file__).resolve().parents[1])
        html = offline.render()
        self.assertNotIn("<!--OFFLINE_", html)
        tags = Markup(html).tags
        for tag, filename in (("style", "offline.css"), ("script", "offline.js")):
            source = (offline.ROOT / "extension_demo" / filename).read_text(encoding="utf-8")
            self.assertEqual(sum(name == tag for name, _ in tags), 1)
            self.assertIn(f"<{tag}>\n{source}\n</{tag}>", html)

    def test_native_workbench_has_no_assistant_or_activation_hook(self):
        html = offline.render()
        tags = Markup(html).tags
        self.assertEqual([attrs.get("data-qiyu-offline") for tag, attrs in tags if tag == "body"], ["1"])
        classes = {cls for _, attrs in tags for cls in attrs.get("class", "").split()}
        self.assertIn("m-kefu-chat", classes)
        # 会话信息面板在脚本里随当前标签动态生成。
        self.assertIn("m-session-info-detail", html)
        tools = {attrs["data-tool"] for _, attrs in tags if "data-tool" in attrs}
        self.assertTrue({"customer", "session"} <= tools)
        self.assertNotIn("assistant", tools)
        self.assertNotRegex(html, r"<button\b[^>]*>[^<]*助手")
        for token in ("fs-panel", "fs-extension-activate", "fsExtensionInstalled",
                      "FSDevice", "FSLive", "FSReadonly", "FSPanel", "FSLocalAI",
                      "chrome.runtime", "chrome-extension://"):
            self.assertNotIn(token, html)

    def test_content_policy_before_assets(self):
        tags = Markup(offline.render()).tags
        policies = [(i, attrs["content"]) for i, (tag, attrs) in enumerate(tags)
                    if tag == "meta" and attrs.get("http-equiv", "").lower() == "content-security-policy"]
        self.assertEqual(len(policies), 1)
        index, policy = policies[0]
        self.assertLess(index, next(i for i, (tag, _) in enumerate(tags) if tag in {"style", "script"}))
        directives = [" ".join(d.split()) for d in policy.split(";") if d.strip()]
        self.assertCountEqual(directives, [
            "default-src 'none'", "script-src 'unsafe-inline'", "style-src 'unsafe-inline'",
            "connect-src 'none'", "img-src data:", "base-uri 'none'", "form-action 'none'",
        ])

    def test_simulated_contact_fields_and_reply_have_separate_targets(self):
        html = offline.render()
        tags = Markup(html).tags
        contacts = [(attrs["data-fs-contact"], tag, attrs.get("type")) for tag, attrs in tags
                    if "data-fs-contact" in attrs]
        self.assertCountEqual(contacts, [
            ("mobile", "input", "tel"), ("phone", "input", "tel"), ("email", "input", "email"),
            ("order", "input", "text"), ("notes", "textarea", None)
        ])
        for tag, attrs in tags:
            if "data-fs-contact" in attrs or "data-fs-reply" in attrs:
                self.assertEqual(attrs.get("autocomplete"), "off")
                self.assertNotIn("value", attrs)
                self.assertNotIn("name", attrs)
        self.assertEqual([(tag, attrs.get("id")) for tag, attrs in tags if "data-fs-reply" in attrs],
                         [("textarea", "draft")])
        self.assertCountEqual([attrs["data-contact-example"] for tag, attrs in tags
                               if tag == "button" and "data-contact-example" in attrs], ["zh", "en"])
        self.assertNotIn("<form", html)
        self.assertNotRegex(html, r"\b(?:localStorage|sessionStorage|indexedDB)\b")

    def test_no_remote_assets_or_transport(self):
        html = offline.render()
        tags = Markup(html).tags
        ids = [attrs["id"] for _, attrs in tags if "id" in attrs]
        self.assertEqual(len(ids), len(set(ids)), "离线页的元素和图标不能共用 ID")
        for tag, attrs in tags:
            self.assertNotIn(tag, {"iframe", "object", "embed", "base"})
            self.assertNotEqual(attrs.get("http-equiv", "").lower(), "refresh")
            for attr in ("src", "href", "srcset", "poster", "action", "formaction", "xlink:href"):
                if attr in attrs:
                    self.assertTrue(attrs[attr].startswith(("#", "data:")), (tag, attr))
                    if attrs[attr].startswith("#"):
                        self.assertIn(attrs[attr][1:], ids)
        # SVG 命名空间标识不会发起请求。
        self.assertIsNone(re.search(r"\b(?:https?|wss?)://", html.replace("http://www.w3.org/2000/svg", ""), re.I))
        self.assertIsNone(re.search(r"@import\b", html, re.I))
        for target in re.findall(r"\burl\(([^)]*)\)", html, re.I):
            self.assertTrue(target.strip(" \t\n'\"").startswith(("data:", "#")))
        self.assertIsNone(re.search(r"\b(?:fetch|sendBeacon|import)\s*\(|\b(?:XMLHttpRequest|WebSocket|EventSource)\b", html))
        self.assertIsNone(re.search(r"local-ai\.js|/api/chat|qiyukf\.com|servehub\.aiconn\.com|\bysf\s*\(", html, re.I))

    def test_repeat_build_writes_only_the_requested_file(self):
        with TemporaryDirectory() as folder, patch.object(offline, "ROOT", Path(folder)):
            output = Path(folder, "dist", "qiyu-staff-offline.html")
            with patch.object(offline, "render", side_effect=["初版", "更新版"]):
                for value in ("初版", "更新版"):
                    self.assertEqual(offline.build(), output)
                    self.assertEqual(output.read_bytes(), value.encode("utf-8"))
            self.assertEqual(list(output.parent.iterdir()), [output])

    def test_malformed_template_rejected_before_build(self):
        with TemporaryDirectory() as folder, patch.object(offline, "ROOT", Path(folder)):
            template = Path(folder, "extension_demo", "offline.html")
            template.parent.mkdir()
            for count in (0, 2):
                template.write_text("<!--OFFLINE_STYLES-->" + "<!--OFFLINE_SCRIPTS-->" * count,
                                    encoding="utf-8")
                with self.assertRaisesRegex(ValueError, "OFFLINE_SCRIPTS"):
                    offline.build()
                self.assertFalse(Path(folder, "dist").exists())


if __name__ == "__main__":
    unittest.main()
