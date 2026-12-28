"""运行 python qiyu_offline.py，将模拟员工端打包为独立 HTML，不包含扩展。"""
import argparse
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path


ROOT = Path(__file__).resolve().parent
HOST, PORT = "127.0.0.1", 18769
FILENAME = "qiyu-staff-offline.html"


def _inline(path, tag):
    source = (ROOT / path).read_text(encoding="utf-8")
    if ("</" + tag) in source.lower():
        raise ValueError(f"{path} 含有会提前结束 {tag} 标签的内容")
    return source


def render() -> str:
    template = (ROOT / "extension_demo/offline.html").read_text(encoding="utf-8")
    styles = "<!--OFFLINE_STYLES-->"
    scripts = "<!--OFFLINE_SCRIPTS-->"
    for marker in (styles, scripts):
        if template.count(marker) != 1:
            raise ValueError(f"模板必须恰好包含一个 {marker}")
    css = _inline("extension_demo/offline.css", "style")
    js = _inline("extension_demo/offline.js", "script")
    return template.replace(styles, f"<style>\n{css}\n</style>").replace(
        scripts, f"<script>\n{js}\n</script>"
    )


def build() -> Path:
    html = render()
    output = ROOT / "dist" / FILENAME
    output.parent.mkdir(exist_ok=True)
    output.write_bytes(html.encode("utf-8"))
    return output


class OfflineServer(ThreadingHTTPServer):
    # Windows 上启用地址复用可能会让请求落入已占用相同端口的旧服务。
    allow_reuse_address = False


class OfflineHandler(BaseHTTPRequestHandler):
    """仅提供这一份工作台，不开放项目文件和目录。"""
    timeout = 5

    def log_message(self, *args):
        pass

    def do_GET(self):
        if self.headers.get_all("Host") != [f"{HOST}:{PORT}"]:
            self.send_error(403)
            return
        if self.path != "/" + FILENAME:
            self.send_error(404)
            return
        body = render().encode("utf-8")
        self.send_response(200)
        self.send_header("Content-Type", "text/html; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Content-Security-Policy", "frame-ancestors 'none'; connect-src 'none'")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        if self.command == "GET":
            self.wfile.write(body)

    do_HEAD = do_GET


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--serve", action="store_true", help="仅在本机预览，无需授予插件文件访问权限")
    if parser.parse_args().serve:
        with OfflineServer((HOST, PORT), OfflineHandler) as server:
            print(f"http://{HOST}:{PORT}/{FILENAME}", flush=True)
            try:
                server.serve_forever()
            except KeyboardInterrupt:
                pass
    else:
        print(build())
