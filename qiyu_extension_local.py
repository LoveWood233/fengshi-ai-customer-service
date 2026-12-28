"""打包 MMOEXP 普通版或授权现场版。"""

import argparse
import base64
import hashlib
import json
from pathlib import Path
import re
import shutil
import sys
from zipfile import ZIP_DEFLATED, ZipFile, ZipInfo


ROOT = Path(__file__).resolve().parent
SOURCE = ROOT / "extension"
# 本机版和现场版共用此公开标识，保留原有源码安装和企业部署的扩展 ID。
PUBLIC_KEY = (
    "MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEAu266fqreWK5q1IfNn/0gxCLvrIyej7keUNd5Y2pA4Buoey7WAtObuHipIe/Ay05uC5CvJdj6F/urdOe/wY1ThpAg4m3sBi5ZL7MfOSLk7SFl56r5DV49i25FmxWEOXQowjSSPtlCvjfSdiF2AywXHc0v1xUqTZN8Ku/u366c9RtS6MyJXNFJ3EaXwE1Wd/Z7TZfc2fPyD4dAo332cJBAv+3QV52hKgOO5zeOAyrWFc44AefHT9/OgL6GyNckCA/ZEZEW/WSMS9mp885dYwPaUTTtIbL0bP8EJALFMTksNdLBEn8EAnXAwQPnEEkk8wkAhEcZmvp4prrAnTY05wV6vwIDAQAB"
)
EXTENSION_ID = "".join(chr(97 + int(c, 16)) for c in
                       hashlib.sha256(base64.b64decode(PUBLIC_KEY)).hexdigest()[:32])
FILES = ("cs.js", "content.js", "core.js", "contact.js", "forms.js", "bubbles.js", "dock.js",
         "embedded.html", "embedded.js", "launcher.js", "live.js", "order-samples.js",
         "order-rules.js", "order-settings.js", "order-data.js", "orders.js", "panel.css", "panel.html", "panel.js", "readonly.js",
         "visitor.js", "worker.js", "feedback.js", "conversation.js")


def pack():
    manifest = json.loads((SOURCE / "manifest.json").read_text(encoding="utf-8"))
    manifest["key"] = PUBLIC_KEY
    folder = ROOT / "dist"
    folder.mkdir(exist_ok=True)
    archive = folder / f"fengshi-assistant-{manifest['version']}.zip"
    with ZipFile(archive, "w", compression=ZIP_DEFLATED) as bundle:
        # 固定归档时间和换行，避免同一版本因电脑、检出时间不同发生无意义的二进制变更。
        for name in ("manifest.json", *FILES):
            content = (json.dumps(manifest, ensure_ascii=False, indent=2) if name == "manifest.json"
                       else (SOURCE / name).read_text(encoding="utf-8"))
            entry = ZipInfo(name)
            entry.create_system = 3
            entry.external_attr = 0o100644 << 16
            bundle.writestr(entry, content, compress_type=ZIP_DEFLATED)
    print(archive)


def site_credentials(tenant):
    try:
        site = json.loads((ROOT / ".qiyu" / "mmoexp-site.local.json").read_text(encoding="utf8"))
        if (site["tenant"] != tenant or not re.fullmatch(r"[A-Za-z0-9_-]{48}", site["access"])):
            raise ValueError()
        return {"tenant": tenant, "access": site["access"]}
    except (OSError, ValueError, KeyError, TypeError):
        sys.exit("缺少匹配的 MMOEXP 现场凭据，请联系部署管理员。")


def site_origin():
    try:
        origin = (ROOT / ".qiyu" / "mmoexp-origin.local.txt").read_text(encoding="utf-8-sig").strip()
    except OSError:
        sys.exit("缺少本机 MMOEXP 服务地址，请联系部署管理员。")
    label = r"[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?"
    if not re.fullmatch(rf"https://{label}(?:\.{label})+", origin):
        sys.exit("服务地址应为 HTTPS 来源，不得包含路径、端口、通配符或凭据。")
    return origin


def pack_site(tenant):
    tenant = tenant.strip().lower()
    if not re.fullmatch(r"[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.servehub\.aiconn\.com", tenant):
        sys.exit("--tenant 仅接受 xxx.servehub.aiconn.com 格式的单层租户主机名。")
    manifest = json.loads((SOURCE / "manifest.json").read_text(encoding="utf-8"))
    version = manifest["version"]
    if not re.fullmatch(r"[0-9]+(?:\.[0-9]+){0,3}", version):
        sys.exit("扩展版本号格式错误。")
    manifest["key"] = PUBLIC_KEY
    manifest["description"] = "现场版。" + manifest["description"]
    service_origin = site_origin()
    manifest["host_permissions"].append(service_origin + "/*")
    manifest["background"]["service_worker"] = "site-worker.js"

    dist = ROOT / "dist"
    dist.mkdir(exist_ok=True)
    if dist.is_symlink() or dist.resolve(strict=True) != dist:
        sys.exit("现场版不可写入链接或重定向的 dist 目录。")
    folder = dist / f"fengshi-assistant-{version}-site"
    if folder.exists() or folder.is_symlink():
        sys.exit("现场版目录已存在，未覆盖。")
    settings = site_credentials(tenant)
    settings["serviceOrigin"] = service_origin
    folder.mkdir(mode=0o700, exist_ok=False)
    for name in (*FILES, "datacenter.js"):
        shutil.copyfile(SOURCE / name, folder / name)
    (folder / "manifest.json").write_text(json.dumps(manifest, ensure_ascii=False, indent=2), encoding="utf-8")
    # 仅现场目录下的后台入口含凭据，普通打包白名单不包含此文件。
    with (folder / "site-worker.js").open("x", encoding="utf-8", newline="\n") as worker:
        worker.write("importScripts('worker.js','feedback.js','datacenter.js');\n")
        worker.write(f"FSDataCenter.register({json.dumps(settings)});\n")
    print(folder)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("action", choices=["pack", "pack-site"])
    parser.add_argument("--tenant", help="现场版绑定的七鱼工作台主机名")
    args = parser.parse_args()
    if args.action == "pack-site":
        if not args.tenant:
            parser.error("pack-site 需要 --tenant 参数")
        pack_site(args.tenant)
    else:
        pack()
