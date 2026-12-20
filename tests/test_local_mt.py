"""只做本地推理，不下载文件。"""
import unittest

import qiyu_local_mt as mt


class OfflineTranslation(unittest.TestCase):
    def test_invalid_input(self):
        for x in ("", "  ", None, "x"*2001):
            with self.assertRaises(RuntimeError):
                mt.translate_en(x)

    @unittest.skipUnless(mt.PYTHON.is_file() and all((mt.ROOT / n).is_file() for n in mt.FILES),
                         "缺少可选离线模型")
    def test_actual_translation(self):
        self.assertIn("包裹", mt.translate_en("I have not received my package yet."))
        self.assertIn("订单", mt.translate_en("Where is my order?"))
