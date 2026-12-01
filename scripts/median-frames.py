#!/usr/bin/env python3
"""三图逐像素中位合成（webgpu.md §8.1）。

用途：同一 URL 连拍三帧，取逐像素中位数，剔除偶发噪点（加载气泡、光标、动画残留），
得到一张"稳态"参照图，便于后续与改动后帧做像素差。

用法：
  py -3 scripts/median-frames.py shot-a.png shot-b.png shot-c.png -o .tmp/n3/median-a.png
  py -3 scripts/median-frames.py .tmp/n3/shots/n0-*.png -o .tmp/n3/median-n0.png

合成前会校验三图尺寸一致；不一致直接报错，不做缩放（缩放会引入插值噪声）。
"""
from __future__ import annotations

import argparse
import sys
from pathlib import Path

import numpy as np
from PIL import Image


def load_frames(paths: list[Path]) -> tuple[np.ndarray, tuple[int, int], str]:
    arrays: list[np.ndarray] = []
    size: tuple[int, int] | None = None
    mode = ""
    for path in paths:
        with Image.open(path) as image:
            mode = mode or image.mode
            if size is None:
                size = image.size
            elif image.size != size:
                raise SystemExit(
                    "尺寸不一致：{0} 是 {1}，期望 {2}".format(path, image.size, size)
                )
            arrays.append(np.asarray(image.convert("RGB"), dtype=np.uint8))
    return np.stack(arrays, axis=0), size or (0, 0), mode


def main() -> int:
    parser = argparse.ArgumentParser(description="多帧逐像素中位合成")
    parser.add_argument("frames", nargs="+", help="同尺寸 PNG 路径，至少 3 张")
    parser.add_argument("-o", "--out", required=True, help="输出 PNG 路径")
    parser.add_argument("--report", help="可选：把每像素最大偏差写到该文本文件")
    args = parser.parse_args()

    paths = [Path(item) for item in args.frames]
    if len(paths) < 3:
        print("[median-frames] 至少需要 3 张图，实际 {0} 张".format(len(paths)), file=sys.stderr)
        return 2
    missing = [str(path) for path in paths if not path.is_file()]
    if missing:
        print("[median-frames] 找不到：{0}".format(", ".join(missing)), file=sys.stderr)
        return 2

    stack, size, mode = load_frames(paths)
    median = np.median(stack, axis=0).round().astype(np.uint8)
    spread = np.abs(stack.astype(np.int16) - median.astype(np.int16)).max(axis=0)

    out_path = Path(args.out)
    out_path.parent.mkdir(parents=True, exist_ok=True)
    Image.fromarray(median, mode="RGB").save(out_path)

    stats = {
        "out": str(out_path),
        "frames": len(paths),
        "size": size,
        "sourceMode": mode,
        "maxDeviation": int(spread.max()),
        "meanDeviation": float(round(float(spread.mean()), 3)),
        "changedPixels": int((spread > 0).sum()),
        "changedRatio": float(round(float((spread > 0).mean()), 5)),
    }
    if args.report:
        report_path = Path(args.report)
        report_path.parent.mkdir(parents=True, exist_ok=True)
        lines = [str(key) + "=" + str(value) for key, value in stats.items()]
        report_path.write_text("\n".join(lines) + "\n", encoding="utf-8")
    print(stats)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
