"""挂在员工站点上的七鱼接口。身份仅由站点自己的服务端登录会话提供。"""

import json
import re
from http import HTTPStatus

from qiyu_staff_api import StaffError


_ROUTES = {
    "/api/qiyu/staff/login": (),
    "/api/qiyu/staff/context": ("sessionId",),
    "/api/qiyu/staff/messages": ("sessionId", "recordId"),
}
_MAX_BODY = 4096


def _trusted_origin(value):
    value = value.lower() if isinstance(value, str) else ""
    match = re.fullmatch(r"(https?)://([a-z0-9.-]+)(?::([0-9]{1,5}))?/?", value)
    if not match:
        raise ValueError("origin 应为完整的站点来源，例如 https://staff.example.com")
    scheme, host, port = match.groups()
    if any(not label or label.startswith("-") or label.endswith("-") for label in host.split(".")):
        raise ValueError("origin 主机名无效")
    if scheme == "http" and host not in ("localhost", "127.0.0.1"):
        raise ValueError("员工站点必须使用 HTTPS，只有本机调试可使用 HTTP")
    if port and not 1 <= int(port) <= 65535:
        raise ValueError("origin 端口无效")
    default = "443" if scheme == "https" else "80"
    if port:
        port = str(int(port))
    authority = host if not port or port == default else f"{host}:{port}"
    return f"{scheme}://{authority}", authority


def _valid_id(value):
    # 七鱼的 int64 在 JS 中可能超出安全整数范围，全程以十进制字符串传递。
    return (isinstance(value, str) and re.fullmatch(r"[1-9][0-9]{0,18}", value)
            and int(value) <= 2**63 - 1)


def _unique_keys(pairs):
    obj = dict(pairs)
    if len(obj) != len(pairs):
        raise ValueError("重复字段")
    return obj


def _read_params(environ, fields):
    content_type = environ.get("CONTENT_TYPE", "")
    if not re.fullmatch(r'application/json(?:\s*;\s*charset\s*=\s*(?:"utf-8"|utf-8))?',
                        content_type.strip(), re.I):
        raise StaffError(415, "CONTENT_TYPE", "请使用 UTF-8 的 application/json")
    length = environ.get("CONTENT_LENGTH")
    if not length:
        raise StaffError(411, "LENGTH_REQUIRED", "缺少请求体长度")
    if not re.fullmatch("[0-9]+", length):
        raise StaffError(400, "INVALID_LENGTH", "请求体长度无效")
    if len(length) > 10 or int(length) > _MAX_BODY:
        raise StaffError(413, "BODY_TOO_LARGE", "请求体超过 4 KiB")
    size = int(length)
    raw = environ["wsgi.input"].read(size)
    try:
        if len(raw) != size:
            raise ValueError("请求体不完整")
        params = json.loads(raw.decode("utf-8"), object_pairs_hook=_unique_keys)
    except (ValueError, RecursionError):
        raise StaffError(400, "INVALID_JSON", "请求体必须是完整有效的 JSON 对象") from None
    if (not isinstance(params, dict) or set(params) != set(fields)
            or not all(_valid_id(value) for value in params.values())):
        raise StaffError(400, "INVALID_PARAMS", "请检查字段和会话 ID，ID 必须为正整数字符串")
    return params


def create_app(service, identify, origin):
    """identify(environ) 由宿主提供，返回 staffId、staffName 字典或 None。

    origin 从部署配置读取，不可从访问者的 Host 或转发请求头推导。
    """
    expected_origin, expected_host = _trusted_origin(origin)
    if not callable(identify):
        raise ValueError("须提供员工认证函数 identify")

    def dispatch(environ):
        path = environ.get("PATH_INFO")
        if path not in _ROUTES:
            raise StaffError(404, "NOT_FOUND", "接口不存在")
        if environ.get("REQUEST_METHOD") != "POST":
            raise StaffError(405, "METHOD_NOT_ALLOWED", "仅支持 POST")
        if (environ.get("HTTP_ORIGIN", "").lower() != expected_origin
                or environ.get("HTTP_HOST", "").lower() != expected_host
                or environ.get("HTTP_X_QIYU_STAFF") != "1"
                or environ.get("HTTP_SEC_FETCH_SITE", "same-origin") != "same-origin"):
            raise StaffError(403, "FORBIDDEN", "仅允许员工站点的同源请求")
        if environ.get("QUERY_STRING"):
            raise StaffError(400, "QUERY_NOT_ALLOWED", "该接口不接受查询参数")
        params = _read_params(environ, _ROUTES[path])
        identity = identify(environ)
        if (not isinstance(identity, dict) or not _valid_id(identity.get("staffId"))
                or not isinstance(identity.get("staffName"), str) or not identity["staffName"].strip()):
            raise StaffError(401, "UNAUTHENTICATED", "请使用已绑定七鱼账号的员工身份登录")
        if path == "/api/qiyu/staff/login":
            return service.login(identity["staffName"])
        if path == "/api/qiyu/staff/context":
            return service.context(identity["staffId"], params["sessionId"])
        return service.messages(identity["staffId"], params["sessionId"], params["recordId"])

    def app(environ, start_response):
        try:
            payload = dispatch(environ)
            body = json.dumps(payload, ensure_ascii=False, allow_nan=False).encode("utf-8")
            status = HTTPStatus.OK
        except StaffError as exc:
            status = HTTPStatus(exc.status)
            body = json.dumps({"error": {"code": exc.code, "message": exc.message}}).encode("utf-8")
        except Exception:
            # 上游异常可能包含签名 URL 或动态口令，不能直接返回给前端。
            status = HTTPStatus.INTERNAL_SERVER_ERROR
            body = json.dumps({"error": {"code": "INTERNAL_ERROR", "message": "员工服务暂不可用"}}).encode("utf-8")
        headers = [
            ("Content-Type", "application/json; charset=utf-8"),
            ("Content-Length", str(len(body))),
            ("Cache-Control", "no-store"),
            ("X-Content-Type-Options", "nosniff"),
            ("Cross-Origin-Resource-Policy", "same-origin"),
        ]
        if status == HTTPStatus.METHOD_NOT_ALLOWED:
            headers.append(("Allow", "POST"))
        start_response(f"{status.value} {status.phrase}", headers)
        return [body]

    return app
