"""Export the pinned VDA Small inference core to a fixed-shape FP16 ONNX graph.

This is a release-engineering tool, not part of the end-user runtime.  It deliberately
exports only the neural network forward pass; video decoding, 32-frame windowing,
overlap alignment and official colour output remain application code.
"""
from __future__ import annotations

import argparse
import sys
from pathlib import Path

import torch
from torch import nn


def _exportable_attention(self, query, key, value, attention_mask=None):
    """Equivalent attention without baddbmm's huge traced beta=0 buffer."""
    if self.upcast_attention:
        query = query.float()
        key = key.float()
    attention_scores = torch.bmm(query, key.transpose(-1, -2)) * self.scale
    if attention_mask is not None:
        attention_scores = attention_scores + attention_mask
    if self.upcast_softmax:
        attention_scores = attention_scores.float()
    attention_probs = attention_scores.softmax(dim=-1).to(value.dtype)
    hidden_states = torch.bmm(attention_probs, value)
    return self.reshape_batch_dim_to_heads(hidden_states)


class _FloatIoFp16Model(nn.Module):
    """Keep simple FP32 I/O while running the network itself in FP16."""

    def __init__(self, model: nn.Module) -> None:
        super().__init__()
        self.model = model

    def forward(self, frames: torch.Tensor) -> torch.Tensor:
        return self.model(frames.half()).float()


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--source", type=Path, required=True)
    parser.add_argument("--checkpoint", type=Path, required=True)
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--input-size", type=int, default=518)
    args = parser.parse_args()

    if args.input_size % 14:
        raise SystemExit("--input-size must be divisible by 14")
    sys.path.insert(0, str(args.source))
    from video_depth_anything.video_depth import VideoDepthAnything
    from video_depth_anything.motion_module.attention import CrossAttention

    # torch.onnx traces the unused first argument of baddbmm(beta=0) as hundreds
    # of megabytes of literal zero tensors. This algebraically equivalent forward
    # keeps the deployable graph close to the actual VDA Small parameter size.
    CrossAttention._attention = _exportable_attention

    model = VideoDepthAnything(
        encoder="vits",
        features=64,
        out_channels=[48, 96, 192, 384],
    )
    model.load_state_dict(torch.load(args.checkpoint, map_location="cpu"), strict=True)
    device = torch.device("cuda" if torch.cuda.is_available() else "cpu")
    # VDA explicitly casts the last feature map to FP32, so keep output_conv2 in
    # FP32 while the rest of the model uses FP16. This mirrors official autocast
    # inference without relying on a whole-graph post-converter.
    model = model.to(device=device, dtype=torch.float16).eval()
    model.head.scratch.output_conv2 = model.head.scratch.output_conv2.float()
    export_model = _FloatIoFp16Model(model).eval()
    sample = torch.zeros(
        (1, 32, 3, args.input_size, args.input_size),
        device=device,
        dtype=torch.float32,
    )
    args.output.parent.mkdir(parents=True, exist_ok=True)
    with torch.inference_mode():
        torch.onnx.export(
            export_model,
            (sample,),
            args.output,
            input_names=["frames"],
            output_names=["depth"],
            opset_version=20,
            do_constant_folding=True,
            dynamo=False,
        )
    print(f"exported={args.output}")
    print(f"bytes={args.output.stat().st_size}")


if __name__ == "__main__":
    main()
