"""离线英译中，适合短客服消息。只在运行 --setup 时下载校验过的公开权重。

python -m venv .qiyu/local-mt/env
.qiyu/local-mt/env/Scripts/python.exe -m pip install --only-binary=:all: numpy sentencepiece onnxruntime
python qiyu_local_mt.py --setup
推荐用该虚拟环境运行服务，首次调用后保留推理会话。
"""

import hashlib
import json
import os
import re
import subprocess
import sys
from functools import lru_cache
from pathlib import Path
from threading import Lock


ROOT = Path(__file__).resolve().parent / ".qiyu" / "local-mt"
ENV = ROOT / "env"
PYTHON = ENV / ("Scripts/python.exe" if os.name == "nt" else "bin/python")
BASE = "https://huggingface.co/Xenova/opus-mt-en-zh/resolve/046f55aec303cdee3e0318604406d4df20f1e8ea/"
FILES = {
    "source.spm": "5775ddc9e3ff2fae91554da56468ad35ff56edaba870fea74447bc7234bfdaa8",
    "target.spm": "81dc94efa84e4025ef38d25d5d07429fe41e3eb29d44003f1db6fe98487b0052",
    "vocab.json": "22c957348eed495ee925afc40a36da3e387c8a34a734c8486967c2dca271613e",
    "encoder_model_quantized.onnx": "d3b7912bf6a9bd27e4c074c2df91d4ff3d5b4bc5f7f6c8d7cc9c805c98fbafee",
    "decoder_model_quantized.onnx": "2c66a3981099b40edbb3a0d65e015d05964d42fecb9780f8422776eff5939112",
}
_LOCK = Lock()


def _read(name, download=False, *, root=ROOT, base=BASE, files=FILES):
    path = root / name
    if download and not path.exists():
        from urllib.request import urlopen
        url = base + ("onnx/" if name.endswith(".onnx") else "") + name
        with urlopen(url, timeout=60) as r:
            if not r.url.startswith("https://"):
                raise RuntimeError("下载地址不安全")
            raw = r.read(60_000_001)
    else:
        raw = path.read_bytes()
    if hashlib.sha256(raw).hexdigest() != files[name]:
        raise RuntimeError("离线模型文件校验失败")
    if download and not path.exists():
        path.write_bytes(raw)
    return raw


@lru_cache(maxsize=3)
def _load(read=_read):
    import onnxruntime as ort
    import sentencepiece as sp

    opt = ort.SessionOptions()
    opt.intra_op_num_threads = 3

    def session(component):
        return ort.InferenceSession(read(component + "_model_quantized.onnx"),
                                    opt, providers=["CPUExecutionProvider"])

    vocab = json.loads(read("vocab.json"))
    return (sp.SentencePieceProcessor(model_proto=read("source.spm")),
            sp.SentencePieceProcessor(model_proto=read("target.spm")),
            vocab, {v: k for k, v in vocab.items()}, session("encoder"), session("decoder"))


def _infer(text, read=_read):
    import numpy as np

    src, tgt, vocab, tokens, encoder, decoder = _load(read)
    # 购物咨询的 my order 经常被误翻为“我的命令”。借用 online 限定词消歧，译后去掉新增限定。
    scoped = re.sub(r"\b(my|your|our|the) order\b", r"\1 online order", text, flags=re.I) if read is _read else text
    parts = src.encode(scoped, out_type=str)
    if len(parts) > 128:
        raise RuntimeError("离线翻译仅支持短消息")
    ids = np.array([[vocab.get(x, vocab["<unk>"]) for x in parts] + [vocab["</s>"]]], dtype=np.int64)
    mask = np.ones_like(ids)
    states, = encoder.run(["last_hidden_state"], {"input_ids": ids, "attention_mask": mask})
    generated = [vocab["<pad>"]]
    for _ in range(min(160, len(parts) * 3 + 12)):
        logits, = decoder.run(["logits"], {"encoder_attention_mask": mask, "encoder_hidden_states": states,
                                           "input_ids": np.array([generated], dtype=np.int64)})
        logits[0, -1, vocab["<pad>"]] = -np.inf
        index = int(logits[0, -1].argmax())
        if index == vocab["</s>"]:
            value = tgt.decode([tokens[x] for x in generated[1:]]).strip()
            if scoped != text and not re.search(r"\bonline\b", text, re.I):
                value = value.replace("在线订单", "订单").replace("网上订单", "订单")
            return value
        generated.append(index)
    raise RuntimeError("离线翻译超出长度限制")


def translate_en(text: str) -> str:
    """使用本地模型翻译一条英文短消息。无依赖或推理失败抛 RuntimeError，不请求外部服务。"""
    if not isinstance(text, str) or not text.strip() or len(text) > 2000:
        raise RuntimeError("请传入非空英文短消息")
    with _LOCK:
        try:
            if PYTHON.exists() and Path(sys.prefix).resolve() != ENV and __name__ != "__main__":
                result = subprocess.run([str(PYTHON), "-I", "-B", str(Path(__file__).resolve()), "--stdin"],
                                        input=text.encode(), stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
                                        timeout=20, check=True)
                value = result.stdout.decode().strip()
            else:
                value = _infer(text.strip())
            if value:
                return value
        except RuntimeError:
            raise
        except Exception:
            pass
    raise RuntimeError("离线翻译不可用，请检查模型及专用虚拟环境")


if __name__ == "__main__":
    if sys.argv[1:] == ["--setup"]:
        ROOT.mkdir(parents=True, exist_ok=True)
        for name in FILES:
            _read(name, download=True)
    elif sys.argv[1:] == ["--stdin"]:
        sys.stdout.buffer.write(translate_en(sys.stdin.buffer.read(8001).decode()).encode())
    else:
        print(__doc__)
