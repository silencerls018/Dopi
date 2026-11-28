"""Pack the three fixed-shape VDA graphs around one deduplicated weight file."""
from __future__ import annotations

import argparse
import hashlib
from pathlib import Path

import onnx
from onnx.external_data_helper import set_external_data


SIZES = (392, 518, 700)
WEIGHTS_FILE = "vda-small-fp16.weights"


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--models", type=Path, required=True)
    parser.add_argument("--output", type=Path, required=True)
    args = parser.parse_args()

    models = {
        size: onnx.load(args.models / f"video_depth_anything_vits_fp16_native_{size}.onnx")
        for size in SIZES
    }
    payloads: dict[str, bytes] = {}
    for model in models.values():
        for tensor in model.graph.initializer:
            if tensor.raw_data:
                payloads.setdefault(hashlib.sha256(tensor.raw_data).hexdigest(), tensor.raw_data)

    args.output.mkdir(parents=True, exist_ok=True)
    weights_path = args.output / WEIGHTS_FILE
    offsets: dict[str, tuple[int, int]] = {}
    with weights_path.open("wb") as weights:
        for digest, payload in sorted(payloads.items()):
            offset = weights.tell()
            weights.write(payload)
            offsets[digest] = (offset, len(payload))

    for size, model in models.items():
        for tensor in model.graph.initializer:
            if not tensor.raw_data:
                continue
            digest = hashlib.sha256(tensor.raw_data).hexdigest()
            offset, length = offsets[digest]
            set_external_data(tensor, WEIGHTS_FILE, offset=offset, length=length)
            tensor.ClearField("raw_data")
        graph_path = args.output / f"vda-small-fp16-{size}.onnx"
        graph_path.write_bytes(model.SerializeToString())
        onnx.checker.check_model(str(graph_path))
        print(f"graph={graph_path} bytes={graph_path.stat().st_size}")

    print(f"weights={weights_path} bytes={weights_path.stat().st_size}")
    print(f"bundle_bytes={sum(file.stat().st_size for file in args.output.iterdir() if file.is_file())}")


if __name__ == "__main__":
    main()
