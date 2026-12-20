"""员工 API 的同源、身份及请求约束，全部使用内存里的模拟服务。"""

import io
import json
import unittest
from unittest.mock import Mock
from wsgiref.util import setup_testing_defaults
from wsgiref.validate import validator

from qiyu_staff_api import StaffError
from qiyu_staff_http import create_app


ORIGIN = "https://staff.example.com"
SESSION = "9223372036854775807"


class StaffHttpTest(unittest.TestCase):
    def setUp(self):
        self.service = Mock(spec=["login", "context", "messages"])
        self.identify = Mock(return_value={"staffId": "47", "staffName": "local-test"})
        self.app = create_app(self.service, self.identify, ORIGIN)

    def request(self, route="login", data=None, **overrides):
        if data is None:
            data = {}
        raw = data if isinstance(data, bytes) else json.dumps(data).encode()
        env = {
            "REQUEST_METHOD": "POST", "PATH_INFO": "/api/qiyu/staff/" + route,
            "SCRIPT_NAME": "", "QUERY_STRING": "", "HTTP_HOST": "staff.example.com", "HTTP_ORIGIN": ORIGIN,
            "HTTP_X_QIYU_STAFF": "1", "CONTENT_TYPE": "application/json; charset=UTF-8",
            "CONTENT_LENGTH": str(len(raw)), "wsgi.url_scheme": "https", "wsgi.input": io.BytesIO(raw),
        }
        setup_testing_defaults(env)
        env.update(overrides)
        start = Mock()
        handler = validator(self.app) if env["CONTENT_LENGTH"].isdigit() else self.app
        result = handler(env, start)
        try:
            body = b"".join(result)
        finally:
            if hasattr(result, "close"):
                result.close()
        status, headers = start.call_args.args
        headers = {name.lower(): value for name, value in headers}
        self.assertEqual(headers["cache-control"], "no-store")
        self.assertEqual(headers["content-length"], str(len(body)))
        self.assertEqual(headers["content-type"], "application/json; charset=utf-8")
        self.assertNotIn("access-control-allow-origin", headers)
        output = json.loads(body)
        self.status = int(status[:3])
        if self.status != 200:
            self.assertEqual(set(output), {"error"})
            self.assertEqual(set(output["error"]), {"code", "message"})
        if self.status == 405:
            self.assertEqual(headers["allow"], "POST")
        return output

    def test_dispatch(self):
        self.service.login.return_value = {"sdkUrl": "https://staff.example.com/embedded"}
        self.assertEqual(self.request(), self.service.login.return_value)
        self.service.login.assert_called_once_with("local-test")
        self.service.context.return_value = {"session": {"id": SESSION}}
        data = {"sessionId": SESSION}
        self.assertEqual(self.request("context", data)["session"]["id"], SESSION)
        self.service.context.assert_called_once_with("47", SESSION)
        self.service.messages.return_value = {"messages": []}
        self.assertEqual(self.request("messages", dict(data, recordId="32")), {"messages": []})
        self.service.messages.assert_called_once_with("47", SESSION, "32")

    def test_authentication_is_not_taken_from_the_request(self):
        for identity in (None, {}, {"staffId": "1", "staffName": " "},
                         {"staffId": "0", "staffName": "someone"}):
            self.identify.return_value = identity
            self.request(HTTP_X_STAFF_ID="1", HTTP_X_STAFF_NAME="someone")
            self.assertEqual(self.status, 401)
        self.assertFalse(self.service.method_calls)

    def test_same_origin_only(self):
        for headers in ({"HTTP_ORIGIN": ""}, {"HTTP_ORIGIN": "null"},
                        {"HTTP_ORIGIN": ORIGIN + ".other.test"},
                        {"HTTP_ORIGIN": "http://staff.example.com"},
                        {"HTTP_HOST": "staff.example.com:8080"}, {"HTTP_HOST": "untrusted.test"},
                        {"HTTP_X_QIYU_STAFF": ""}, {"HTTP_SEC_FETCH_SITE": "same-site"},
                        {"HTTP_SEC_FETCH_SITE": "cross-site"}):
            with self.subTest(headers=headers):
                self.request(**headers)
                self.assertEqual(self.status, 403)
        self.assertFalse(self.service.method_calls)
        self.identify.assert_not_called()

    def test_restrict_origin_configuration(self):
        for origin in (None, "https://..", "http://staff.example.com", "http://127.0.0.1.bad", "https://host/path",
                       "https://name@host", "https://host:99999", "https://host?query", "*"):
            with self.assertRaises(ValueError):
                create_app(self.service, self.identify, origin)
        with self.assertRaises(ValueError):
            create_app(self.service, None, ORIGIN)
        for host in ("127.0.0.1:8766", "localhost:9000"):
            origin = "http://" + host
            self.app = create_app(self.service, self.identify, origin)
            self.service.login.return_value = {"sdkUrl": "/demo"}
            self.request(HTTP_ORIGIN=origin, HTTP_HOST=host, **{"wsgi.url_scheme": "http"})
            self.assertEqual(self.status, 200)

    def test_fixed_routes_methods_and_body_limits(self):
        self.request("arbitrary-proxy")
        self.assertEqual(self.status, 404)
        for method in ("GET", "OPTIONS", "DELETE"):
            self.request(REQUEST_METHOD=method)
            self.assertEqual(self.status, 405)
        for headers, status in (({"QUERY_STRING": "sessionId=42"}, 400),
                                ({"CONTENT_TYPE": "text/plain"}, 415),
                                ({"CONTENT_LENGTH": ""}, 411), ({"CONTENT_LENGTH": "-1"}, 400),
                                ({"CONTENT_LENGTH": "3"}, 400), ({"CONTENT_LENGTH": "4097"}, 413)):
            self.request(**headers)
            self.assertEqual(self.status, status)
        self.assertFalse(self.service.method_calls)
        self.service.login.return_value = {"sdkUrl": "/demo"}
        self.request(data=b"{}" + b" " * 4094)
        self.assertEqual(self.status, 200)

    def test_reject_malformed_credentials_unknown_fields_and_imprecise_ids(self):
        for data in ({"staffName": "admin"}, {"url": "https://example.com"}, [], b"{", b"\xff"):
            self.request(data=data)
            self.assertEqual(self.status, 400)
        for value in ("0", "-1", "01", "1 ", "１", "9223372036854775808", 1, True, None):
            self.request("context", {"sessionId": value})
            self.assertEqual(self.status, 400)
        self.request("context", b'{"sessionId":"1","sessionId":"2"}')
        self.assertEqual(self.status, 400)
        self.request("messages", {"sessionId": "1"})
        self.assertEqual(self.status, 400)
        self.request("context", {"sessionId": "2", "uid": "other"})
        self.assertEqual(self.status, 400)
        self.assertFalse(self.service.method_calls)

    def test_error_contract_and_redaction(self):
        self.service.context.side_effect = StaffError(403, "DENIED", "没有会话访问权限")
        data = self.request("context", {"sessionId": SESSION})
        self.assertEqual(self.status, 403)
        self.assertEqual(data, {"error": {"code": "DENIED", "message": "没有会话访问权限"}})
        self.service.login.side_effect = RuntimeError("test-login-token")
        self.assertNotIn("test-login-token", str(self.request()))
        self.assertEqual(self.status, 500)
        self.identify.side_effect = RuntimeError("test-staff-session")
        self.assertNotIn("test-staff-session", str(self.request()))
        self.assertEqual(self.status, 500)


if __name__ == "__main__":
    unittest.main()
