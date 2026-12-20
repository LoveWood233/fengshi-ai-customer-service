"""扩展后台的离线 WSGI 合约测试。"""

import json
import unittest
from io import BytesIO
from unittest.mock import Mock

from qiyu_extension_api import create_app
from qiyu_staff_api import StaffError


ORIGIN = "chrome-extension://" + "abcdefghijklmnop" * 2
SID = "9007199254741100"
ROWS = [{"from": "client", "text": "Where is my order?"}, {"from": "staff", "text": "请稍等"}]
ANALYZE = {"sessionId": SID, "messages": ROWS}
TRANSLATE = {"sessionId": SID, "draft": "请稍等", "language": "en-US"}


class GatewayTests(unittest.TestCase):
    def setUp(self):
        self.engine = Mock()
        self.engine.analyze.return_value = {"language": "en"}
        self.engine.translate.return_value = {"text": "One moment, please."}
        self.identify = Mock(return_value={"staffId": "7", "staffName": "demo"})
        self.staff = Mock()
        self.staff.context.return_value = {"records": []}
        self.app = create_app(self.engine, self.identify, ORIGIN, self.staff)

    def request(self, action="analyze", data=ANALYZE, status=200, **overrides):
        raw = data if isinstance(data, bytes) else json.dumps(data).encode()
        env = {"HTTP_ORIGIN": ORIGIN, "HTTP_AUTHORIZATION": "Bearer fake.token-123",
               "PATH_INFO": "/api/assistant/" + action, "REQUEST_METHOD": "POST",
               "CONTENT_TYPE": "application/json; charset=utf-8",
               "CONTENT_LENGTH": str(len(raw)), "wsgi.input": BytesIO(raw), **overrides}
        send = Mock()
        payload = b"".join(self.app(env, send))
        code, headers = send.call_args.args
        self.assertEqual(int(code.split()[0]), status)
        self.headers = dict(headers)
        self.assertEqual(self.headers["Cache-Control"], "no-store")
        self.assertNotIn("Access-Control-Allow-Credentials", self.headers)
        self.assertNotIn("Set-Cookie", self.headers)
        self.assertNotIn(b"private", payload)
        if status == 204:
            self.assertFalse(payload)
            return
        self.assertEqual(int(self.headers["Content-Length"]), len(payload))
        result = json.loads(payload)
        if status >= 400:
            self.assertEqual(set(result["error"]), {"code", "message"})
        return result

    def test_assigned_employee_and_minimal_engine_inputs(self):
        self.assertEqual(self.request(), {"language": "en"})
        self.identify.assert_called_once_with("fake.token-123")
        self.assertEqual(self.headers["Access-Control-Allow-Origin"], ORIGIN)
        self.staff._assigned.assert_called_once_with("7", SID)
        self.engine.analyze.assert_called_once_with(ROWS)
        self.assertEqual(self.request("translate", TRANSLATE), self.engine.translate.return_value)
        self.engine.translate.assert_called_once_with("请稍等", "en-US")
        self.assertEqual(self.staff._assigned.call_count, 2)
        self.assertEqual(self.request("context", {"sessionId": SID}), {"records": []})
        self.staff.context.assert_called_once_with("7", SID)

    def test_without_history(self):
        self.app = create_app(self.engine, self.identify, ORIGIN)
        self.request("context", {"sessionId": SID}, 503)
        self.request()
        self.request("translate", TRANSLATE)

    def test_only_configured_origin_and_no_cookies(self):
        for origin in ("*", "null", "", ORIGIN + "/", ORIGIN + ".test", "https://example.org",
                       "chrome-extension://" + "x" * 32, ORIGIN.upper(), None):
            with self.assertRaises(ValueError):
                create_app(self.engine, self.identify, origin)
            self.request(status=403, HTTP_ORIGIN=origin)
            self.assertNotIn("Access-Control-Allow-Origin", self.headers)
        self.request(status=403, HTTP_COOKIE="a=b")
        self.identify.assert_not_called()

    def test_preflight_never_runs_application_code(self):
        env = {"REQUEST_METHOD": "OPTIONS", "HTTP_AUTHORIZATION": "",
               "HTTP_ACCESS_CONTROL_REQUEST_METHOD": "POST",
               "HTTP_ACCESS_CONTROL_REQUEST_HEADERS": "authorization, Content-Type"}
        self.request(status=204, **env)
        self.assertEqual(self.headers["Access-Control-Allow-Origin"], ORIGIN)
        self.assertEqual(self.headers["Access-Control-Allow-Methods"], "POST")
        self.assertIn("Authorization", self.headers["Access-Control-Allow-Headers"])
        self.request(status=403, **dict(env, HTTP_ORIGIN="null"))
        self.request(status=403, **dict(env, HTTP_ACCESS_CONTROL_REQUEST_METHOD="DELETE"))
        self.request(status=403, **dict(env, HTTP_ACCESS_CONTROL_REQUEST_HEADERS="X-Staff-ID"))
        self.identify.assert_not_called()

    def test_authentication(self):
        for header in ("", "Basic a", "Bearer ", "Bearer a b", "Bearer a,b", "Bearer a\n",
                       "Bearer ==", "Bearer " + "x" * 9000):
            self.request(status=401, HTTP_AUTHORIZATION=header)
        self.identify.assert_not_called()
        for who in (None, {}, {"staffId": "7"}, {"staffId": "01", "staffName": "demo"},
                    {"staffId": "8", "staffName": " "}):
            self.identify.return_value = who
            self.request(status=401)
        self.staff._assigned.assert_not_called()
        self.engine.analyze.assert_not_called()

    def test_request_shape_and_size(self):
        self.request("missing", status=404)
        self.request(status=405, REQUEST_METHOD="GET")
        self.request(status=400, QUERY_STRING="token=private")
        self.request(status=415, CONTENT_TYPE="text/plain")
        self.request(status=411, CONTENT_LENGTH="")
        self.request(status=413, CONTENT_LENGTH="999999")
        for length in ("-1", "1000", "3"):
            self.request(status=400, CONTENT_LENGTH=length)
        for bad in (b"\xff", b"{", b'{"sessionId":"1","sessionId":"2"}', None, [], {},
                    dict(ANALYZE, staffId="7")):
            self.request(data=bad, status=400)
        for sid in (True, 123, "", "-1", "01", "0", "１２", str(2**63)):
            self.request(data=dict(ANALYZE, sessionId=sid), status=400)
        self.staff._assigned.assert_not_called()

    def test_model_input_limits(self):
        for rows in (None, [], ROWS * 6, [ROWS[1]], ["test"], [{"from": "client"}],
                     [dict(ROWS[0], name="private")], [dict(ROWS[0], **{"from": "system"})],
                     [dict(ROWS[0], text="\ud800")], [dict(ROWS[0], text="   ")]):
            self.request(data=dict(ANALYZE, messages=rows), status=400)
        for count, length in ((1, 2001), (7, 1800)):
            rows = [dict(ROWS[0], text="字" * length)] * count
            self.request(data=dict(ANALYZE, messages=rows), status=413)
        for language in (None, "", "en_US", "en\nprivate", "1", "en;"):
            self.request("translate", dict(TRANSLATE, language=language), 400)
        self.request("translate", dict(TRANSLATE, draft=""), 400)
        self.request("translate", dict(TRANSLATE, draft="x" * 2001), 413)
        self.staff._assigned.assert_not_called()
        self.request(data=dict(ANALYZE, messages=[dict(ROWS[0], text="🙂" * 2000)] * 6))
        self.request("translate", dict(TRANSLATE, language="zh-Hant-TW"))

    def test_denied_or_failed_calls_hide_raw_errors(self):
        self.staff._assigned.side_effect = StaffError(403, "private", "private")
        self.request(status=403)
        self.request("translate", TRANSLATE, 403)
        self.engine.analyze.assert_not_called()
        self.engine.translate.assert_not_called()
        self.staff._assigned.side_effect = None
        self.engine.analyze.side_effect = StaffError(429, "private", "private")
        self.request(status=429)
        self.engine.analyze.side_effect = RuntimeError("private")
        self.request(status=500)
        self.identify.side_effect = RuntimeError("private")
        self.request(status=500)


if __name__ == "__main__":
    unittest.main()
