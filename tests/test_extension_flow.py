"""用本地假响应核对员工授权、七鱼历史和模型之间的数据边界。"""

import io
import json
import unittest
from unittest.mock import patch

from qiyu_extension_server import build_application
from qiyu_staff_api import DETAIL, RECORDS


class ExtensionFlow(unittest.TestCase):
    def setUp(self):
        self.env = {"FS_EXTENSION_ORIGIN": "chrome-extension://" + "a" * 32,
                    "FS_AI_ENDPOINT": "https://model.example.org/v1/chat/completions",
                    "FS_AI_MODEL": "fixture-model", "FS_AI_KEY": "fixture-key",
                    "QIYU_API_HOST": "qiyukf.com", "QIYU_APP_KEY": "sample-app",
                    "QIYU_APP_SECRET": "fixture-secret"}
        self.identify = lambda t: {"staffId": "81", "staffName": "agent"} if t == "employee" else None
        self.app = build_application(self.identify, self.env)
        self.session = {"id": 9111001, "staffId": 81, "userId": 3412, "foreignId": "member-private"}
        self.msg = {"sessionId": "9111001", "messages": [{"from": "client", "text": "email me at test@example.org"}]}

    def post(self, route, payload, status=200):
        doc = json.dumps(payload).encode()
        env = {"HTTP_ORIGIN": self.env["FS_EXTENSION_ORIGIN"], "HTTP_AUTHORIZATION": "Bearer employee",
               "PATH_INFO": "/api/assistant/" + route, "REQUEST_METHOD": "POST",
               "CONTENT_TYPE": "application/json", "CONTENT_LENGTH": str(len(doc)), "wsgi.input": io.BytesIO(doc)}
        body = self.app(env, lambda code, headers: self.assertEqual(int(code.split()[0]), status))
        return json.loads(b"".join(body))

    @patch("qiyu_staff_api.QiyuClient.post")
    @patch("qiyu_extension_model.HTTPSConnection")
    def test_analyze_and_context_use_separate_sources(self, transport, api):
        api.side_effect = [{"data": self.session}, {"data": self.session},
                           {"result": [{"id": 12, "sessionType": 6, "workSheetTitle": "private history"}]}]
        reply = {"language": "en", "translations": ["邮箱 [EMAIL_1]"],
                 "replies": [{"tone": tone, "zh": "您好", "text": "Hello"} for tone in ("简洁", "专业", "安抚")]}
        conn = transport.return_value
        response = conn.getresponse.return_value
        response.status = 200
        response.read.return_value = json.dumps({"choices": [{"finish_reason": "stop",
            "message": {"content": json.dumps(reply)}}]}).encode()
        self.assertEqual(self.post("analyze", self.msg), reply)
        result = self.post("context", {"sessionId": "9111001"})
        self.assertEqual(result["records"][0]["workSheetTitle"], "private history")
        self.assertEqual([args.args[0] for args in api.call_args_list], [DETAIL, DETAIL, RECORDS])
        self.assertEqual(api.call_args.args[1], {"uid": "member-private"})
        conn.request.assert_called_once()
        body = conn.request.call_args.kwargs["body"].decode()
        self.assertIn("[EMAIL_1]", body)
        for private in ("test@example.org", "member-private", "private history", "employee", "9111001", "3412"):
            self.assertNotIn(private, body)

    @patch("qiyu_staff_api.QiyuClient.post")
    @patch("qiyu_extension_model.HTTPSConnection")
    def test_reassigned_session_never_sent_to_model(self, transport, api):
        api.return_value = {"data": dict(self.session, staffId=77)}
        self.post("analyze", self.msg, 403)
        transport.assert_not_called()

    def test_refuses_silent_fallback(self):
        del self.env["QIYU_APP_SECRET"]
        with self.assertRaises(KeyError):
            build_application(self.identify, self.env)
        self.app = build_application(self.identify, dict(self.env, FS_VERIFY_QIYU="0"))
        self.post("context", {"sessionId": "9111001"}, 503)


if __name__ == "__main__":
    unittest.main()
