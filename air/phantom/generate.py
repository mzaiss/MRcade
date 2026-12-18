#!/usr/bin/env python3
"""Single-slice axial head phantom in the BIfTI format.

Four tissues (fat, white matter, gray matter, CSF) on one 168×168 slice.
T1 and T2 are uniform 3 T scalars. Density is a partial-volume map.

The AIR game loads these files. Its ideal inversion-recovery signal uses
density and T1 only (perfect 180° from equilibrium, TE = 0, TR = ∞):

    S_i(r, t) = ρ_i(r) * (1 - 2 * exp(-t / T1_i))

Run from anywhere:

    python3 air/phantom/generate.py
"""

from __future__ import annotations

import base64
import json
import math
from pathlib import Path

import nibabel as nib
import numpy as np
from bifti import BiftiPhantom, BiftiTissue, NumpyPhantom, PhantomSystem, PhantomUnits
from PIL import Image

ROOT = Path(__file__).resolve().parent
N = 168
T_MAX_PREVIEW = (0.0, 0.277, 0.589, 1.040, 2.773, 4.0)

# 3 T, seconds. Null time is T1 * ln 2.
T1 = {"fat": 0.400, "wm": 0.850, "gm": 1.500, "csf": 4.000}
T2 = {"fat": 0.080, "wm": 0.070, "gm": 0.095, "csf": 2.000}
PD = {"fat": 0.88, "wm": 0.55, "gm": 0.84, "csf": 1.00}
ORDER = ("fat", "wm", "gm", "csf")


def soft_ell(x, y, cx, cy, rx, ry, rot=0.0, edge=0.2):
    ca, sa = math.cos(rot), math.sin(rot)
    dx, dy = x - cx, y - cy
    xr = ca * dx + sa * dy
    yr = -sa * dx + ca * dy
    d = np.sqrt((xr / rx) ** 2 + (yr / ry) ** 2)
    return np.clip((1.0 - d) / edge, 0.0, 1.0)


def build_density():
    """Exclusive partial-volume fractions, then scaled by proton density."""
    cx = (N - 1) / 2.0
    ii, jj = np.mgrid[0:N, 0:N].astype(np.float64)
    # i is left→right, j is anterior→posterior down the image (row 0 = anterior).
    x = (ii - cx) / (N / 2.0)
    y = (cx - jj) / (N / 2.0)

    head = soft_ell(x, y, 0.0, -0.02, 0.84, 0.98, edge=0.045)
    ear_l = soft_ell(x, y, -0.86, -0.04, 0.11, 0.18, edge=0.22)
    ear_r = soft_ell(x, y, 0.86, -0.04, 0.11, 0.18, edge=0.22)
    nose = soft_ell(x, y, 0.0, 0.98, 0.13, 0.14, edge=0.28)
    head = np.clip(np.maximum(head, np.maximum(ear_l, ear_r)), 0, 1)
    head = np.clip(np.maximum(head, nose), 0, 1)

    # Inside this ellipse is skull or brain, so subcutaneous fat stops here.
    scalp_inner = soft_ell(x, y, 0.0, -0.03, 0.70, 0.82, edge=0.04)
    fat = np.clip(head * (1.0 - scalp_inner), 0.0, 1.0)

    bx, by = 0.0, -0.045
    dx, dy = x - bx, y - by
    pr = np.hypot(dx, dy)
    pa = np.arctan2(dx, dy)  # 0 at anterior
    brain_r = 0.575 * (1.0 + 0.075 * np.cos(2.0 * pa) + 0.04 * np.cos(pa))
    brain_d = pr / np.maximum(brain_r, 1e-6)
    brain = np.clip((1.0 - brain_d) / 0.045, 0.0, 1.0)

    wm = np.clip((1.0 - brain_d / 0.70) / 0.055, 0.0, 1.0)

    vent_l = soft_ell(x, y, -0.11, 0.00, 0.055, 0.145, rot=0.58, edge=0.22)
    vent_r = soft_ell(x, y, 0.11, 0.00, 0.055, 0.145, rot=-0.58, edge=0.22)
    vent_3 = soft_ell(x, y, 0.0, -0.11, 0.024, 0.07, edge=0.30)
    atrium_l = soft_ell(x, y, -0.15, -0.18, 0.05, 0.055, edge=0.26)
    atrium_r = soft_ell(x, y, 0.15, -0.18, 0.05, 0.055, edge=0.26)

    # A handful of short cortical sulci, not a radial spoke pattern.
    sulc = np.zeros((N, N), dtype=np.float64)
    for cx_s, cy_s, rx_s, ry_s, rot_s in (
        (-0.30, 0.20, 0.022, 0.07, 1.0),
        (0.30, 0.20, 0.022, 0.07, -1.0),
        (-0.40, 0.00, 0.020, 0.065, 0.15),
        (0.40, 0.00, 0.020, 0.065, -0.15),
        (-0.28, -0.22, 0.022, 0.06, -0.7),
        (0.28, -0.22, 0.022, 0.06, 0.7),
        (0.0, 0.34, 0.018, 0.055, 0.0),
    ):
        sulc = np.maximum(sulc, soft_ell(x, y, cx_s, cy_s, rx_s, ry_s, rot_s, edge=0.35))
    sulc *= brain

    # Anterior interhemispheric fissure. Deep white matter stays connected.
    fiss = np.exp(-0.5 * (x / 0.012) ** 2) * (y > 0.10) * brain

    csf = np.clip(vent_l + vent_r + vent_3 + atrium_l + atrium_r + sulc + 0.85 * fiss, 0.0, 1.0)
    csf = np.minimum(csf, brain)

    rest = brain - csf
    wm = np.minimum(wm, np.clip(rest, 0.0, 1.0))
    gm = np.clip(rest - wm, 0.0, 1.0)
    fat = fat * (1.0 - brain)

    maps = {"fat": fat, "wm": wm, "gm": gm, "csf": csf}
    for name in ORDER:
        m = maps[name]
        m[m < 0.025] = 0.0
        maps[name] = m * PD[name]

    total = sum(maps[name] for name in ORDER)
    if float(total.max()) > 1.02:
        raise RuntimeError(f"density sum {total.max():.3f} exceeds 1")
    return maps


def write_nifti(maps):
    stacks = [maps[name].astype(np.float32) for name in ORDER]
    data = np.stack(stacks, axis=-1)[:, :, None, :]  # x, y, z, tissue
    voxel = 220.0 / N
    # RAS+: +x right, +y anterior. Image row j increases posteriorly, so y basis is negative.
    affine = np.array(
        [
            [voxel, 0.0, 0.0, -110.0],
            [0.0, -voxel, 0.0, 110.0],
            [0.0, 0.0, 5.0, -2.5],
            [0.0, 0.0, 0.0, 1.0],
        ],
        dtype=np.float64,
    )
    img = nib.Nifti1Image(data, affine)
    img.header.set_xyzt_units("mm", "sec")
    img.header["descrip"] = b"AIR single-slice head"
    img.header.set_slope_inter(1.0, 0.0)
    path = ROOT / "head_density.nii.gz"
    nib.save(img, str(path))
    return path


def write_json():
    tissues = {
        name: BiftiTissue.from_dict(
            {
                "density": f"head_density.nii.gz[{i}]",
                "T1": T1[name],
                "T2": T2[name],
            }
        )
        for i, name in enumerate(ORDER)
    }
    phantom = BiftiPhantom(
        PhantomUnits.default(),
        PhantomSystem(42.5764, 3.0),
        tissues,
    )
    path = ROOT / "head.json"
    phantom.save(path)
    return path


def write_embed(json_path, nii_path):
    spec = json.loads(json_path.read_text())
    payload = {
        "json": spec,
        "niiGz": base64.b64encode(nii_path.read_bytes()).decode("ascii"),
    }
    text = (
        "// Generated by generate.py. Bytes of head_density.nii.gz plus head.json.\n"
        "window.AIR_BIFTI=" + json.dumps(payload, separators=(",", ":")) + ";\n"
    )
    path = ROOT / "embed.js"
    path.write_text(text)
    return path


def verify(json_path):
    loaded = NumpyPhantom.load(json_path)
    names = list(loaded.tissues)
    if tuple(names) != ORDER:
        raise RuntimeError(f"tissue order {names}")
    total = None
    for name in ORDER:
        tissue = loaded.tissues[name]
        density = np.asarray(tissue.density, dtype=np.float64)
        if density.shape != (N, N, 1):
            raise RuntimeError(f"{name} shape {density.shape}")
        if float(np.max(density)) < 0.2:
            raise RuntimeError(f"{name} is empty")
        t1 = float(np.mean(np.asarray(tissue.T1, dtype=np.float64)))
        if abs(t1 - T1[name]) > 1e-6:
            raise RuntimeError(f"{name} T1 {t1}")
        # Ideal null: every voxel of a uniform-T1 tissue is zero at T1 ln 2.
        tn = t1 * math.log(2.0)
        signal = density * (1.0 - 2.0 * math.exp(-tn / t1))
        if float(np.max(np.abs(signal))) > 1e-6:
            raise RuntimeError(f"{name} did not null")
        plane = density[:, :, 0]
        total = plane if total is None else total + plane
        print(
            f"  {name:4}  T1={t1:.3f}s  null={tn * 1000:.0f} ms"
            f"  maxρ={plane.max():.2f}  voxels>{0.05}: {int((plane > 0.05).sum())}"
        )
    print(f"  max density sum {float(total.max()):.3f}")


def preview(maps):
    """Magnitude and phase at a few inversion times, for a visual check."""
    scale = max(float(sum(maps[n] for n in ORDER).max()), 1e-6)
    panels = []
    for t in T_MAX_PREVIEW:
        signed = np.zeros((N, N), dtype=np.float64)
        for name in ORDER:
            signed += maps[name] * (1.0 - 2.0 * math.exp(-t / T1[name]))
        mag = np.clip(np.abs(signed) / scale, 0, 1)
        mag_rgb = np.stack([mag, mag, mag], axis=-1)
        pos = signed >= 0
        amp = mag[..., None]
        blue = np.array([0.27, 0.55, 1.0])
        amber = np.array([1.0, 0.69, 0.19])
        phase = np.where(pos[..., None], amber, blue) * amp
        # Row 0 is anterior (top). Array index [i, j] is (x, y-down).
        panels.append(np.concatenate([mag_rgb.transpose(1, 0, 2), phase.transpose(1, 0, 2)], axis=1))
    mosaic = (np.concatenate(panels, axis=0) * 255).astype(np.uint8)
    Image.fromarray(mosaic).save("/tmp/air_preview.png")
    # Anatomy color plate.
    rgb = np.zeros((N, N, 3), dtype=np.float64)
    rgb += maps["fat"][..., None] * np.array([0.93, 0.72, 0.28])
    rgb += maps["wm"][..., None] * np.array([0.82, 0.86, 0.92])
    rgb += maps["gm"][..., None] * np.array([0.45, 0.58, 0.72])
    rgb += maps["csf"][..., None] * np.array([0.15, 0.82, 0.84])
    plate = (np.clip(rgb, 0, 1).transpose(1, 0, 2) * 255).astype(np.uint8)
    Image.fromarray(plate).save("/tmp/air_anatomy.png")


def main():
    maps = build_density()
    nii_path = write_nifti(maps)
    json_path = write_json()
    embed_path = write_embed(json_path, nii_path)
    print(f"wrote {json_path.name}, {nii_path.name} ({nii_path.stat().st_size} bytes), {embed_path.name}")
    verify(json_path)
    preview(maps)
    print("preview /tmp/air_anatomy.png /tmp/air_preview.png")


if __name__ == "__main__":
    main()
