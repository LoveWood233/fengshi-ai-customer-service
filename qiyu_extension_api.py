"""仅供指定扩展页面使用的 WSGI 端点。所有生产请求须通过 HTTPS。"""

import json
import re
from http import HTTPStatus

from qiyu_staff_api import StaffError

_ROUTES = {
    "/api/assistant/analyze": {"sessionId", "messages"},
    "/api/assistant/translate": {"sessionId", "draft", "language"},
    "/api/assistant/context": {"sessionId"},
}
_MAX_BYTES = 160 * 1024  # 12,000 个字符，即使转为 JSON 代理对也能容纳。
_LANGUAGE = re.compile(
    r"[a-z]{2,3}(?:-[a-z]{4})?(?:-[a-z]{2}|-[0-9]{3})?(?:-[a-z0-9]{5,8}|-[0-9][a-z0-9]{3}){0,3}",
    re.ASCII | re.I,
)
# 仅使用本地定义的错误，不向浏览器传递认证、模型或七鱼返回的原始异常。
_ERRORS = {
    400: ("INVALID_REQUEST", "请检查会话编号、消息和语言参数。"),
    401: ("UNAUTHENTICATED", "员工凭证无效或已过期，请重新登录。"),
    403: ("FORBIDDEN", "扩展或员工没有此会话的权限。"),
    404: ("NOT_FOUND", "未找到接口或记录。"),
    405: ("METHOD_NOT_ALLOWED", "仅支持 POST 和 OPTIONS。"),
    411: ("LENGTH_REQUIRED", "请求缺少长度信息。"),
    413: ("TOO_LARGE", "请求内容过长，请缩短后重试。"),
    415: ("CONTENT_TYPE", "请使用 UTF-8 编码的 JSON。"),
    429: ("RATE_LIMIT", "请求过于频繁，请稍后重试。"),
    500: ("INTERNAL_ERROR", "服务暂不可用，请稍后重试。"),
    502: ("UPSTREAM_ERROR", "上游服务响应异常。"),
    503: ("UNAVAILABLE", "相应服务未配置或暂不可用。"),
    504: ("TIMEOUT", "上游服务超时，请稍后重试。"),
}


def _reject(status):
    raise StaffError(status, *_ERRORS[status])


def _valid_id(value):
    return (isinstance(value, str) and re.fullmatch(r"[1-9][0-9]{0,18}", value)
            and int(value) < 2**63)


def _validate_text(value):
    if not isinstance(value, str) or not value.strip() or re.search(r"[\0\ud800-\udfff]", value):
        _reject(400)
    if len(value) > 2000:
        _reject(413)


def _unique(pairs):
    obj = dict(pairs)
    if len(obj) != len(pairs):
        _reject(400)
    return obj


def _payload(env, fields):
    if not re.fullmatch(r'application/json(?:\s*;\s*charset\s*=\s*(?:"utf-8"|utf-8))?',
                        env.get("CONTENT_TYPE", "").strip(), re.ASCII | re.I):
        _reject(415)
    length = env.get("CONTENT_LENGTH")
    if not length:
        _reject(411)
    if not re.fullmatch("[0-9]{1,10}", length):
        _reject(400)
    size = int(length)
    if size > _MAX_BYTES:
        _reject(413)
    raw = env["wsgi.input"].read(size)
    if len(raw) != size:
        _reject(400)
    try:
        data = json.loads(raw.decode("utf-8"), object_pairs_hook=_unique)
    except (ValueError, RecursionError):
        _reject(400)
    if not isinstance(data, dict) or set(data) != fields or not _valid_id(data["sessionId"]):
        _reject(400)
    if "messages" in data:
        rows = data["messages"]
        if not isinstance(rows, list) or not 1 <= len(rows) <= 10:
            _reject(400)
        for row in rows:
            if (not isinstance(row, dict) or set(row) != {"from", "text"}
                    or row["from"] not in ("client", "staff")):
                _reject(400)
            _validate_text(row["text"])
        if not any(row["from"] == "client" for row in rows):
            _reject(400)
        if sum(len(row["text"]) for row in rows) > 12000:
            _reject(413)
    if "draft" in data:
        _validate_text(data["draft"])
        if not isinstance(data["language"], str) or not _LANGUAGE.fullmatch(data["language"]):
            _reject(400)
    return data


def create_app(engine, identify, origin, staff_service=None):
    """identify(token) 负责校验员工令牌的有效期、签发方、受众和权限。

    成功返回含 staffId 与 staffName 的字典。配置 staff_service 后每次调用都会
    验证当前接待归属。未配置时仅提供 AI 功能，员工访问范围由 identify 控制。
    """
    if not isinstance(origin, str) or not re.fullmatch(r"chrome-extension://[a-p]{32}", origin):
        raise ValueError("origin 必须是指定扩展的完整来源")
    if not callable(identify):
        raise ValueError("必须提供员工认证函数")

    def dispatch(env):
        if env.get("HTTP_ORIGIN") != origin or env.get("HTTP_COOKIE"):
            _reject(403)
        path = env.get("PATH_INFO")
        if path not in _ROUTES:
            _reject(404)
        if env.get("QUERY_STRING"):
            _reject(400)
        method = env.get("REQUEST_METHOD")
        if method == "OPTIONS":
            requested = env.get("HTTP_ACCESS_CONTROL_REQUEST_HEADERS", "")
            names = {name.strip().lower() for name in requested.split(",")} if requested else set()
            if (env.get("HTTP_ACCESS_CONTROL_REQUEST_METHOD") != "POST"
                    or not names <= {"authorization", "content-type"}):
                _reject(403)
            return 204, b""
        if method != "POST":
            _reject(405)
        header = env.get("HTTP_AUTHORIZATION", "")
        match = re.fullmatch(r"(?i:Bearer) +([a-zA-Z0-9._~+/-]+=*)", header) if len(header) <= 8192 else None
        if not match:
            _reject(401)
        identity = identify(match[1])
        if (not isinstance(identity, dict) or not _valid_id(identity.get("staffId"))
                or not isinstance(identity.get("staffName"), str) or not identity["staffName"].strip()):
            _reject(401)
        data = _payload(env, _ROUTES[path])
        staff_id, sid = identity["staffId"], data["sessionId"]
        if path == "/api/assistant/context":
            if staff_service is None:
                _reject(503)
            result = staff_service.context(staff_id, sid)
        else:
            if staff_service is not None:
                staff_service._assigned(staff_id, sid)
            if path == "/api/assistant/analyze":
                result = engine.analyze(data["messages"])
            else:
                result = engine.translate(data["draft"], data["language"])
        return 200, json.dumps(result, ensure_ascii=False, allow_nan=False).encode("utf-8")

    def app(environ, start_response):
        try:
            status, body = dispatch(environ)
        except StaffError as err:
            status = err.status if err.status in _ERRORS else 502
        except Exception:
            status = 500
        headers = [("Cache-Control", "no-store"), ("Vary", "Origin"),
                   ("X-Content-Type-Options", "nosniff")]
        if environ.get("HTTP_ORIGIN") == origin:
            headers.append(("Access-Control-Allow-Origin", origin))
        if status == 204:
            headers.extend([("Access-Control-Allow-Methods", "POST"),
                            ("Access-Control-Allow-Headers", "Authorization, Content-Type")])
        else:
            if status >= 400:
                code, message = _ERRORS[status]
                body = json.dumps({"error": {"code": code, "message": message}}).encode("utf-8")
            if status == 405:
                headers.append(("Allow", "POST, OPTIONS"))
            if status == 401:
                headers.append(("WWW-Authenticate", "Bearer"))
            headers.extend([("Content-Type", "application/json; charset=utf-8"),
                            ("Content-Length", str(len(body)))])
        start_response(f"{status} {HTTPStatus(status).phrase}", headers)
        return [body]

    return app
