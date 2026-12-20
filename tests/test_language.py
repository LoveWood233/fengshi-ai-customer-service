"""语言识别不能以英文猜测不确定的客户消息。"""
import unittest
from unittest.mock import patch

from qiyu_language import detect_language


class LanguageTests(unittest.TestCase):
    def test_service_sentences(self):
        cases = {
            "Where is my order?": "en",
            "I have not received my package yet.": "en",
            "I haven’t received a tracking number either.": "en",
            "昨日届いたバッグを返品したいのですが、可能ですか？": "ja",
            "Kệ sách mình vừa nhận bị thiếu phụ kiện.": "vi",
            "我的订单在哪里": "zh",
            "Où est ma commande ?": "fr",
            "Je souhaite retourner mon colis.": "fr",
            "¿Dónde está mi pedido?": "es",
            "Wo ist mein Paket?": "de",
        }
        for text, code in cases.items():
            with self.subTest(text=text):
                self.assertEqual(detect_language(text), code)
                with patch("qiyu_language._model", return_value=None):
                    self.assertEqual(detect_language(text), code)

    def test_ambiguous(self):
        for value in ("", "12345678", "[REF_1]", "https://example.org/where-is-my-order",
                      "2026-12-12", "OK", "👋", "user@example.org", "AB12345"):
            self.assertEqual(detect_language(value), "und")
        with patch("qiyu_language._model", return_value=None):
            self.assertEqual(detect_language("Köszönöm szépen"), "und")
