"""运行浏览器扩展的本地静态演示。两个端口模拟不同来源的业务网页与工具条。"""

from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from threading import Thread


HOST = "127.0.0.1"
DESK_PORT, TOOLBAR_PORT = 8767, 8768
ROOT = Path(__file__).resolve().parent
FILES = {
    "/" + name: ROOT / "extension_demo" / name
    for name in ("desk.html", "embed.html", "desk.js", "desk.css", "preview.js",
                 "staff.html", "staff.css", "staff.js")
}
FILES.update({
    "/extension/" + name: ROOT / "extension" / name
    for name in ("samples.js", "adapter.js", "app.js", "panel.css", "settings.js", "core.js",
                 "device.js", "local-ai.js", "live.js", "readonly.js")
})
TYPES = {".html": "text/html", ".css": "text/css", ".js": "text/javascript"}
CSP = (
    "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; "
    "base-uri 'none'; form-action 'none'; "
    f"frame-src http://{HOST}:{TOOLBAR_PORT}; frame-ancestors http://{HOST}:{DESK_PORT}"
)


class DemoHandler(BaseHTTPRequestHandler):
    timeout = 10

    def log_message(self, *args):
        pass

    def do_GET(self):
        if self.headers.get_all("Host") != [f"{HOST}:{self.server.server_port}"]:
            self.send_error(403)
            return
        path = self.path.partition("?")[0]
        if path == "/":
            self.send_response(302)
            self.send_header("Location", "/desk.html")
            self.end_headers()
            return
        file = FILES.get(path)
        if not file or not file.is_file():
            self.send_error(404)
            return
        body = file.read_bytes()
        self.send_response(200)
        self.send_header("Content-Type", TYPES[file.suffix] + "; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        policy = CSP
        if path == "/staff.html":
            policy += "; connect-src http://127.0.0.1:11439/api/chat"
        self.send_header("Content-Security-Policy", policy)
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Referrer-Policy", "no-referrer")
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        if self.command == "GET":
            self.wfile.write(body)

    do_HEAD = do_GET


def main():
    with ThreadingHTTPServer((HOST, DESK_PORT), DemoHandler) as desk, \
            ThreadingHTTPServer((HOST, TOOLBAR_PORT), DemoHandler) as toolbar:
        thread = Thread(target=toolbar.serve_forever, daemon=True)
        thread.start()
        try:
            print(f"只读助手 http://{HOST}:{DESK_PORT}/staff.html", flush=True)
            print(f"独立工作台 http://{HOST}:{DESK_PORT}/desk.html", flush=True)
            print(f"嵌入工作台 http://{HOST}:{DESK_PORT}/embed.html", flush=True)
            desk.serve_forever()
        except KeyboardInterrupt:
            pass
        finally:
            toolbar.shutdown()
            thread.join()


if __name__ == "__main__":
    main()
