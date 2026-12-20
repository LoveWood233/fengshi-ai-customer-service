"""仅使用虚构示例测试企业端脱敏。"""

import unittest

from qiyu_redact import Redactor


class RedactorTests(unittest.TestCase):
    def test_request_local_labels_and_no_stored_plaintext(self):
        mask = Redactor()
        self.assertEqual(mask.mask("Alex+test@example.org"), "[EMAIL_1]")
        self.assertEqual(mask.mask("new@example.org alex+test@example.org"), "[EMAIL_2] [EMAIL_1]")
        self.assertNotIn("example.org", repr(vars(mask)))
        self.assertEqual(Redactor().mask("new@example.org"), "[EMAIL_1]")

    def test_phone_and_numbers(self):
        mask = Redactor()
        self.assertEqual(mask.mask("+1 (415) 555-0198"), "[NUMBER_1]")
        self.assertEqual(mask.mask("+14155550198"), "[NUMBER_1]")
        for value in ("+86 138 0000 0000", "+44 20 7946 0958", "415.555.0198",
                      "０１０-１２３４５６７８", "138\u200b00000000",
                      "4111 1111 1111 1111", "123-45-6789", "11010119900101000X"):
            with self.subTest(value=value):
                self.assertRegex(mask.mask(value), r'^\[(NUMBER|REF)_\d+\]$')

    def test_reference_codes(self):
        mask = Redactor()
        self.assertEqual(mask.mask("订单号：AbC-123456"), "订单号：[REF_1]")
        self.assertEqual(mask.mask("order #ABC-123456"), "order #[REF_1]")
        self.assertEqual(mask.mask("tracking number: 123456"), "tracking number: [REF_2]")
        for value in ("物流号：ZX99", "运单号 999999", "invoice ID: A-3456", "Order No. AB123",
                      "1Z999AA10123456784", "SF0123456789"):
            with self.subTest(value=value):
                self.assertIn("[REF_", mask.mask(value))

    def test_credentials_links_and_ips(self):
        mask = Redactor()
        self.assertEqual(mask.mask("https://example.org/?token=private&name=Alex"), "[URL_1]")
        self.assertEqual(mask.mask("192.0.2.1 2001:db8::1"), "[IP_1] [IP_2]")
        self.assertEqual(mask.mask("IP ::1"), "IP [IP_3]")
        self.assertEqual(mask.mask('password="a b c"'), 'password=[SECRET_1]')
        for value in ("Authorization: Bearer opaque-token", "验证码 112233", "密码：私人密码",
                      "api_key=server-sample-key", "sk-not-a-real-secret", '{"token":"abcdef"}'):
            with self.subTest(value=value):
                self.assertIn("[SECRET_", mask.mask(value))

    def test_self_reported_identity(self):
        mask = Redactor()
        self.assertEqual(mask.mask("我叫张三，收货地址：北京市海淀区示例路10号。"),
                         "我叫[NAME_1]，收货地址：[ADDRESS_1]。")
        self.assertEqual(mask.mask("My name is Jane Doe and I need help. I live at 20 Example Street"),
                         "My name is [NAME_2] and I need help. I live at [ADDRESS_2]")
        self.assertEqual(mask.mask("I'm Jane Doe, shipping address: 1 Main Rd"),
                         "I'm [NAME_2], shipping address: [ADDRESS_3]")

    def test_ordinary_chat(self):
        for value in ("", "2026-12-18 13:56:20", "我在2026年12月18日购买了3件衣服，何时发货？",
                      "I'm missing 3 items.", "I am still waiting for my order.",
                      "I ordered 2 packs on 2026-12-08 for $22.50.", "サイズを変更できますか？"):
            with self.subTest(value=value):
                self.assertEqual(Redactor().mask(value), value)
        with self.assertRaises(TypeError):
            Redactor().mask(None)


if __name__ == "__main__":
    unittest.main()
