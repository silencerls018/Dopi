"""Compare the deployable DirectML graph with its PyTorch FP16 source model."""
from __future__ import annotations

import argparse
import gc
import sys
import time
from pathlib import Path

import numpy as np
import onnxruntime as ort
import torch


def _exportable_attention(self, query, key, value, attention_mask=None):
    if self.upcast_attention:
        query = query.float()
        key = key.float()
    scores = torch.bmm(query, key.transpose(-1, -2)) * self.scale
    if attention_mask is not None:
        scores = scores + attention_mask
    if self.upcast_softmax:
        scores = scores.float()
    probabilities = scores.softmax(dim=-1).to(value.dtype)
    return self.reshape_batch_dim_to_heads(torch.bmm(probabilities, value))


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--source", type=Path, required=True)
    parser.add_argument("--checkpoint", type=Path, required=True)
    parser.add_argument("--onnx", type=Path, required=True)
    parser.add_argument("--input-size", type=int, default=518)
    args = parser.parse_args()

    rng = np.random.default_rng(20260903)
    frames = rng.normal(0.0, 0.75, (1, 32, 3, args.input_size, args.input_size)).astype(np.float32)

    sys.path.insert(0, str(args.source))
    from video_depth_anything.video_depth import VideoDepthAnything
    from video_depth_anything.motion_module.attention import CrossAttention

    CrossAttention._attention = _exportable_attention
    model = VideoDepthAnything(encoder="vits", features=64, out_channels=[48, 96, 192, 384])
    model.load_state_dict(torch.load(args.checkpoint, map_location="cpu"), strict=True)
    model = model.to(device="cuda", dtype=torch.float16).eval()
    model.head.scratch.output_conv2 = model.head.scratch.output_conv2.float()
    started = time.perf_counter()
    with torch.inference_mode():
        expected = model(torch.from_numpy(frames).to(device="cuda", dtype=torch.float16)).float().cpu().numpy()
    print(f"pytorch_seconds={time.perf_counter() - started:.2f}")
    del model
    torch.cuda.empty_cache()
    gc.collect()

    options = ort.SessionOptions()
    options.enable_mem_pattern = False
    options.execution_mode = ort.ExecutionMode.ORT_SEQUENTIAL
    session = ort.InferenceSession(str(args.onnx), sess_options=options, providers=["DmlExecutionProvider"])
    started = time.perf_counter()
    actual = session.run(None, {"frames": frames})[0]
    print(f"directml_seconds={time.perf_counter() - started:.2f}")

    difference = np.abs(expected - actual)
    correlation = float(np.corrcoef(expected.ravel(), actual.ravel())[0, 1])
    scale = max(float(np.mean(np.abs(expected))), 1e-8)
    print(f"mae={float(difference.mean()):.8f}")
    print(f"relative_mae={float(difference.mean()) / scale:.8f}")
    print(f"max_error={float(difference.max()):.8f}")
    print(f"correlation={correlation:.8f}")
    print(f"finite={bool(np.isfinite(actual).all())}")


if __name__ == "__main__":
    main()
