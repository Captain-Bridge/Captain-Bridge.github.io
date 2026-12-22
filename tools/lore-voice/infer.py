"""Cache token times from the site's Opus files. Run from the repository root."""

import codecs
import json
import math
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import numpy as np
import kaldi_native_fbank as knf
import onnxruntime as rt
import soundfile as sf
from scipy.signal import resample_poly

from align import ROOT, CACHE, entries

CACHE.mkdir(parents=True, exist_ok=True)
rt.set_default_logger_severity(3)
# Byte-BPE alphabet (icefall.byte_utils.PRINTABLE_BASE_CHARS)
alphabet = [
    *range(256, 288),
    *range(32, 127),
    *range(288, 306),
    *range(308, 319),
    *range(321, 329),
    *range(330, 383),
    *range(384, 423),
]
decoder = {chr(c): b for b, c in enumerate(alphabet)}


class Recognizer:
    def __init__(self, lang):
        self.zh = lang == "zh"
        self.stride = 4 if self.zh else 8
        model = next(ROOT.glob("sherpa*-" + lang + "-*/model.int8.onnx"))
        self.symbols = {
            int(i): s
            for s, i in (
                row.rsplit(" ", 1)
                for row in (model.parent / "tokens.txt").read_text(encoding="utf8").splitlines()
            )
        }
        opts = rt.SessionOptions()
        opts.intra_op_num_threads = 2
        opts.inter_op_num_threads = 1
        opts.add_session_config_entry("session.intra_op.allow_spinning", "0")
        self.sess = rt.InferenceSession(str(model), sess_options=opts, providers=["CPUExecutionProvider"])

    def features(self, waveform):
        if self.zh:
            opts = knf.FbankOptions()
            opts.frame_opts.dither = 0
            opts.frame_opts.snip_edges = False
            opts.mel_opts.num_bins = 80
            opts.mel_opts.high_freq = -400
            fbank = knf.OnlineFbank(opts)
        else:
            fbank = knf.OnlineNemoFbank(knf.NemoFbankOptions())
        fbank.accept_waveform(16000, waveform.tolist())
        fbank.input_finished()
        if not self.zh:
            return fbank.get_frames(0, fbank.num_frames_ready)[0]
        return np.stack([fbank.get_frame(i) for i in range(fbank.num_frames_ready)])

    def recognize(self, wave):
        m = self.features(wave)
        prev = -1
        byte_reader = codecs.getincrementaldecoder("utf8")("ignore")
        result = []
        # Score 20 seconds at once, with 2.4 seconds of extra context
        # on both sides. Only the middle window emits token times.
        for i in range(0, len(m), 2000):
            start = max(0, i - 240)
            frames = m[start : i + 2240]
            n = np.array([len(frames)], "i8")
            if self.zh:
                inp = dict(x=frames[None], x_lens=n)
            else:
                x = (frames - frames.mean(0)) / (frames.std(0, ddof=1) + 1e-5)
                inp = dict(audio_signal=x.T[None].copy(), length=n)
            logits = self.sess.run(None, inp)[0][0]
            for j, k in enumerate(logits.argmax(1)):
                t = start + j * self.stride
                if not i <= t < i + 2000:
                    continue
                old, prev = prev, k
                if k == old or (k <= 2 if self.zh else k == 1024):
                    continue
                text = self.symbols[k].replace("▁", " ")
                if self.zh:
                    text = byte_reader.decode(bytes(decoder.get(c, 32) for c in text)).strip()
                if text:
                    result.append([10 * t, text])
        return result


def process(task):
    lang, item = task
    target = CACHE / (item["id"] + "." + lang + ".json")
    path = Path("source") / item["audio"]["src" if lang == "zh" else "en"].lstrip("/")
    if target.exists() and target.stat().st_mtime >= path.stat().st_mtime:
        return
    wave, rate = sf.read(path, dtype="float32")
    if wave.ndim > 1:
        wave = wave.mean(1)
    factor = math.gcd(rate, 16000)
    wave = resample_poly(wave, 16000 // factor, rate // factor)
    wave *= 0.82 / np.max(np.abs(wave))
    tokens = nets[lang].recognize(wave)
    blocks = wave[: len(wave) // 320 * 320].reshape(-1, 320)
    power = np.rint(10 * np.log10((blocks**2).mean(1) + 1e-10)).astype(int).tolist()
    target.write_text(
        json.dumps(dict(duration=round(len(wave) / 16), tokens=tokens, power=power), ensure_ascii=False),
        encoding="utf8",
    )
    print(round(time.time() - since, 1), lang, item["id"], len(tokens), flush=True)


if __name__ == "__main__":
    since = time.time()
    nets = {lang: Recognizer(lang) for lang in ("zh", "en")}
    tasks = [(lang, item) for item in entries() for lang in nets]
    with ThreadPoolExecutor(max_workers=3) as pool:
        list(pool.map(process, tasks))
