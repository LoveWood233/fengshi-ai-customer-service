"""打包独立的本机版扩展，或在专用回环端口运行禁用云模型的 Ollama。"""

import argparse
import base64
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys
from zipfile import ZIP_DEFLATED, ZipFile


ROOT = Path(__file__).resolve().parent
SOURCE = ROOT / "extension"
HOST = "127.0.0.1:11439"
MODEL = "qwen3:4b"
# 仅本机版安装包使用此公开标识，保留原有源码安装和企业部署的扩展 ID。
PUBLIC_KEY = (
    "MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEAu266fqreWK5q1IfNn/0gxCLvrIyej7keUNd5Y2pA4Buoey7WAtObuHipIe/Ay05uC5CvJdj6F/urdOe/wY1ThpAg4m3sBi5ZL7MfOSLk7SFl56r5DV49i25FmxWEOXQowjSSPtlCvjfSdiF2AywXHc0v1xUqTZN8Ku/u366c9RtS6MyJXNFJ3EaXwE1Wd/Z7TZfc2fPyD4dAo332cJBAv+3QV52hKgOO5zeOAyrWFc44AefHT9/OgL6GyNckCA/ZEZEW/WSMS9mp885dYwPaUTTtIbL0bP8EJALFMTksNdLBEn8EAnXAwQPnEEkk8wkAhEcZmvp4prrAnTY05wV6vwIDAQAB"
)
EXTENSION_ID = "".join(chr(97 + int(c, 16)) for c in
                       hashlib.sha256(base64.b64decode(PUBLIC_KEY)).hexdigest()[:32])
FILES = ("adapter.js", "app.js", "business.js", "content.js", "core.js", "device.js", "guard.js",
         "contact.js", "forms.js", "bubbles.js", "dock.js", "embedded.html", "embedded.js", "launcher.js",
         "live.js", "local-ai.js", "mmoexp.js", "panel.css", "panel.html", "panel.js", "readonly.js",
         "samples.js", "settings.js", "translation-settings.js", "translator.js", "worker.js")


def pack():
    manifest = json.loads((SOURCE / "manifest.json").read_text(encoding="utf-8"))
    manifest["key"] = PUBLIC_KEY
    folder = ROOT / "dist"
    folder.mkdir(exist_ok=True)
    archive = folder / f"fengshi-assistant-{manifest['version']}.zip"
    with ZipFile(archive, "w", compression=ZIP_DEFLATED) as bundle:
        bundle.writestr("manifest.json", json.dumps(manifest, ensure_ascii=False, indent=2))
        for name in FILES:
            bundle.write(SOURCE / name, name)
    print(archive)


def local_env(extension_id):
    if not re.fullmatch("[a-p]{32}", extension_id):
        raise ValueError("扩展 ID 应由 32 个 a 至 p 的小写字母组成")
    return dict(os.environ, OLLAMA_HOST=HOST, OLLAMA_NO_CLOUD="1",
                OLLAMA_ORIGINS="chrome-extension://" + extension_id,
                OLLAMA_NOHISTORY="1", OLLAMA_DEBUG="0")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("action", choices=["pack", "serve", "pull"])
    parser.add_argument("--extension-id", default=EXTENSION_ID, help="仅源码直接安装时需要指定")
    args = parser.parse_args()
    if args.action == "pack":
        pack()
    else:
        program = shutil.which("ollama")
        if not program:
            sys.exit("请先在本机安装 Ollama，或使用浏览器本机翻译。")
        command = ["pull", MODEL] if args.action == "pull" else ["serve"]
        sys.exit(subprocess.call([program, *command], env=local_env(args.extension_id)))
