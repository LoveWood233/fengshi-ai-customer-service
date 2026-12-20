"""仅供本地实验的日语、越南语短消息转译。经英语中转，可能漏译或误译，不可自动发送。

先按 qiyu_local_mt.py 说明配置依赖及英中模型，再运行
python qiyu_more_mt.py --setup
.qiyu/local-mt/env/Scripts/python.exe -B qiyu_more_mt.py --test

仅 --setup 下载公开权重。推理及 --test 完全离线。
基础模型 Helsinki-NLP/opus-mt-ja-en、opus-mt-vi-en 为 Apache-2.0。
"""

import re
import subprocess
import sys
from functools import partial
from pathlib import Path

if __name__ == "__main__" and sys.flags.isolated:
    sys.path.insert(0, str(Path(__file__).resolve().parent))

import qiyu_local_mt as mt


_REVISIONS = {
    "ja": "1a906cfaaf7c8f4193f67f5885c082aa6dbd9d16",
    "vi": "541dfd72ec07e8f1563795e0224408ad8d729e80",
}
_HASHES = {
    "ja": {
        "source.spm": "d0b5c3b10b5959f056ff2c86e2f2356129242ff1fc72d3a4a34d6a8c0eee4e57",
        "target.spm": "35d89c704e270d441fade716a3931d49c43179400682edcca7f180694982a2f6",
        "vocab.json": "a1667b43d021e09c76f385101bd473f20b5691a12cdca7dda43e4a8daff20021",
        "encoder_model_quantized.onnx": "345262b16bcdda1468b0f3380c112b7ce79f731176b4b1d21f6edd5b2ae0d25c",
        "decoder_model_quantized.onnx": "ec639efdbb8dd9a5c458ab3aeeaee34402b21200eb9c24a95a32a16f0bb22d66",
    },
    "vi": {
        "source.spm": "9deb4f9e7bebd3876f4bf238a9eb52f2f95a1fba2210a4a8239167c55c15e67d",
        "target.spm": "629182070d11db929990c603779345a11743b749f6586f224829303fa979c138",
        "vocab.json": "f84f995b939f2411294d0723df4aaf7853d0bd07143b530edec0697c7d75aa5d",
        "encoder_model_quantized.onnx": "fa7bd78e8bed6bdc03728f62f1592c4bb52d9e12795496604c1e990e102abdb2",
        "decoder_model_quantized.onnx": "7ba31d206ad237dbd35dbf46b9fe4d0368c082fd9e2d0e9603bd709facf4119d",
    },
}
_READERS = {
    lang: partial(mt._read, root=mt.ROOT / (lang + "-en"), files=_HASHES[lang],
                  base=f"https://huggingface.co/Xenova/opus-mt-{lang}-en/resolve/{revision}/")
    for lang, revision in _REVISIONS.items()
}


def translate_to_zh(text, language):
    """离线分句转译到简体中文。最多 200 字符、4 个短句，失败时不返回部分结果。"""
    if (not isinstance(language, str) or language not in _READERS or not isinstance(text, str)
            or not text.strip() or len(text) > 200):
        raise RuntimeError("仅支持日语或越南语短消息")
    sentences = [s.strip() for s in re.split(r"(?<=[。？！?!])\s*|(?<=\.)\s+|\n+", text) if s.strip()]
    if not 1 <= len(sentences) <= 4:
        raise RuntimeError("请将消息拆分为短句")
    with mt._LOCK:
        try:
            if mt.PYTHON.exists() and Path(sys.prefix).resolve() != mt.ENV and __name__ != "__main__":
                result = subprocess.run([str(mt.PYTHON), "-I", "-B", str(Path(__file__).resolve()), "--stdin", language],
                                        input=text.encode(), stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
                                        timeout=25, check=True)
                return result.stdout.decode().strip()
            parts = []
            for sentence in sentences:
                pivot = mt._infer(sentence, _READERS[language])
                value = mt._infer(pivot) if pivot else ""
                if not re.search(r"[\u3400-\u9fff]", value):
                    raise RuntimeError("转译未产生中文")
                parts.append(value)
            return " ".join(parts)
        except RuntimeError:
            raise
        except Exception:
            raise RuntimeError("请检查转译模型文件与专用虚拟环境") from None


if __name__ == "__main__":
    if sys.argv[1:] == ["--setup"]:
        for lang, reader in _READERS.items():
            (mt.ROOT / (lang + "-en")).mkdir(parents=True, exist_ok=True)
            for name in _HASHES[lang]:
                reader(name, download=True)
    elif sys.argv[1:] == ["--test"]:
        for sample, code in [("注文した商品がまだ届きません。", "ja"), ("Tôi vẫn chưa nhận được hàng.", "vi")]:
            print(sample, "→", translate_to_zh(sample, code))
    elif len(sys.argv) == 3 and sys.argv[1] == "--stdin":
        sys.stdout.buffer.write(translate_to_zh(sys.stdin.buffer.read(801).decode(), sys.argv[2]).encode())
    else:
        print(__doc__)
