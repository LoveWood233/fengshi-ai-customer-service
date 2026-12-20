"""只模拟海外查客，不访问本地凭据和网络。"""

import json
import os
import unittest
from unittest.mock import Mock, patch
from urllib.parse import parse_qs, urlsplit

from qiyu_auth import qiyu_auth_params
from qiyu_overseas_probe import OverseasProbe


UID = "synthetic-访客"
PROFILE = {"foreign_id": UID, "status": 1, "name": "张示例", "tags": [1, 2], "phone": "private"}
RECORDS = {"result": [{"uid": UID, "mobile": "private"}], "total": 1}


def reply(obj, status=200):
    res = Mock(status=status)
    res.read.return_value = obj if isinstance(obj, bytes) else json.dumps(obj).encode()
    return res


class ProbeTests(unittest.TestCase):
    def setUp(self):
        fake = patch("qiyu_overseas_probe.HTTPSConnection")
        self.client = fake.start()
        self.addCleanup(fake.stop)
        self.conn = self.client.return_value
        self.probe = OverseasProbe("sample", "example-secret")

    def lookup(self, crm, records):
        self.conn.getresponse.side_effect = [crm, records]
        out = self.probe.lookup(UID)
        for value in (UID, "private", "张示例", "example-secret"):
            self.assertNotIn(value, repr(out))
        return out

    @patch("qiyu_auth.time.time", return_value=1730000000)
    def test_signed_readonly_requests_and_summary(self, clock):
        result = self.lookup(reply({"code": 200, "data": PROFILE}), reply(RECORDS))
        self.assertEqual(result, {
            "crm": {"http": 200, "code": 200, "state": "found",
                    "profile": {"name": "张**", "uidMatched": True, "tagCount": 2}},
            "records": {"http": 200, "code": None, "state": "found", "count": 1}
        })
        self.assertEqual(self.client.call_count, 2)
        for call in self.client.call_args_list:
            self.assertEqual(call.args, ("servehub.aiconn.com",))
            self.assertEqual(call.kwargs, {"timeout": 8})
        endpoints = [("/openapi/crm/queryCrmInfo", "foreignId"), ("/openapi/user/service/record", "uid")]
        for call, (path, field) in zip(self.conn.request.call_args_list, endpoints):
            self.assertEqual(call.args[0], "POST")
            parsed = urlsplit(call.args[1])
            self.assertEqual(parsed.path, path)
            body = call.kwargs["body"]
            self.assertEqual(json.loads(body), {field: UID})
            params = qiyu_auth_params(body, app_key="sample", app_secret="example-secret")
            self.assertEqual(parse_qs(parsed.query), {k: [str(v)] for k, v in params.items()})

    def test_missing_is_specific_to_the_requested_uid(self):
        for msg, state in [("Cant find User:" + UID, "missing"), ("Cant find User: " + UID, "missing"),
                           ("Cant find User:someone-else", "error"), ("private", "error")]:
            out = self.lookup(reply({"code": 147013, "message": "user not exists"}),
                              reply({"code": 14500, "message": msg}))
            self.assertEqual(out["crm"]["state"], "missing")
            self.assertEqual(out["records"]["state"], state)
            self.assertIsNone(out["records"]["count"])

    def test_visitor_with_no_crm_card(self):
        out = self.lookup(reply({"code": 147013}), reply({"code": 200, "total": 0, "result": []}))
        self.assertEqual(out["records"]["state"], "found")
        self.assertEqual(out["records"]["count"], 0)
        self.assertIsNone(out["crm"]["profile"])

    def test_mismatches_and_deleted(self):
        for row in [dict(PROFILE, foreign_id="other"), dict(PROFILE, status=2), {}, None]:
            out = self.lookup(reply({"code": 200, "data": row}), reply(RECORDS))
            self.assertIsNone(out["crm"]["profile"])
            self.assertIsNone(out["records"]["count"])
        for records in [{"result": [{"uid": "other"}], "total": 1},
                        {"result": [{}], "total": 1}, dict(RECORDS, code=14002), dict(RECORDS, total=9)]:
            out = self.lookup(reply({"code": 200, "data": PROFILE}), reply(records))
            self.assertIsNone(out["records"]["count"])

    def test_failures_never_leak_details_or_follow_redirects(self):
        redirect = reply({"private": 1}, 302)
        out = self.lookup(redirect, TimeoutError("private"))
        self.assertEqual(out["crm"]["http"], 302)
        self.assertIsNone(out["records"]["http"])
        redirect.read.assert_not_called()
        self.assertEqual(self.client.call_count, 2)
        out = self.lookup(reply(b"private"), reply(b"private" * 300000))
        self.assertEqual([x["state"] for x in out.values()], ["error", "error"])

    def test_invalid_uid_is_offline(self):
        for uid in (None, 42, "", "a" * 513, " uid", "a\nb"):
            out = self.probe.lookup(uid)
            self.assertEqual([x["state"] for x in out.values()], ["error", "error"])
        self.client.assert_not_called()

    @patch.dict(os.environ, {}, clear=True)
    @patch("qiyu_overseas_probe.Path.read_text")
    def test_configuration_never_mixes_sources(self, read):
        read.return_value = "AppKey: local\nAppSecret：local-secret"
        self.assertEqual(OverseasProbe.from_local()._key, "local")
        os.environ["QIYU_APP_KEY"] = "environment"
        with self.assertRaises(ValueError):
            OverseasProbe.from_local()
        os.environ["QIYU_APP_SECRET"] = "example-secret"
        self.assertEqual(OverseasProbe.from_local()._key, "environment")
        read.assert_called_once()


if __name__ == "__main__":
    unittest.main()
