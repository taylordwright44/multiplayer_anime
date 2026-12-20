# Stylizes CC0 photo materials (ambientCG) for the building pieces' cel look: tileable grayscale detail maps. The
# seams (mortar, the gaps between boards, the shingles' edges) are the height map's local dips, clean and dark, with
# a slightly darker band along them; each face between them (a board, a stone, a shingle) is one flat tone — the
# photo's mean brightness over it, in a few steps. Mean ½ (build-view.js multiplies the pieces' own colours by 2 × it).
# Usage: stylize-build.py <dl> <out>   (<dl>/<AssetId>/<AssetId>_1K-JPG_Color.jpg and _Displacement.jpg)
import sys, os, glob
import numpy as np
from PIL import Image, ImageFilter
dl, out = sys.argv[1], sys.argv[2]
os.makedirs(out, exist_ok=True)

def load(name, kind):
    f = glob.glob(os.path.join(dl, name, f'*_{kind}.jpg'))
    return Image.open(f[0]).convert('L') if f else None

def wrap_filter(im, f):  # filter a tileable image without seams: tile 3 × 3, filter, crop the middle
    w, h = im.size
    big = Image.new(im.mode, (w * 3, h * 3))
    for i in range(3):
        for j in range(3): big.paste(im, (i * w, j * h))
    return f(big).crop((w, h, 2 * w, 2 * h))

def soft_posterize(x, levels, softness):  # x in 0..1 → `levels` bands with smooth steps between them
    y = x * (levels - 1)
    base = np.floor(y); fr = y - base
    t = np.clip((fr - 0.5) / softness + 0.5, 0, 1); t = t * t * (3 - 2 * t)
    return (base + t) / (levels - 1)

def stretch(a, lo=2, hi=98):
    l, h = np.percentile(a, (lo, hi)); return np.clip((a - l) / max(h - l, 1e-6), 0, 1)

def labels(face):
    """the connected faces (4-neighbours, wrapping round the edges: the tile's faces continue on its other side);
    0: seam"""
    H, W = face.shape; lab = np.zeros((H, W), np.int32); n = 0
    fl = face.ravel(); lb = lab.ravel()
    for start in np.flatnonzero(fl):
        if lb[start]: continue
        n += 1; lb[start] = n; stack = [start]
        while stack:
            i = stack.pop(); y, x = divmod(i, W)
            for j in (((y - 1) % H) * W + x, ((y + 1) % H) * W + x, y * W + (x - 1) % W, y * W + (x + 1) % W):
                if fl[j] and not lb[j]: lb[j] = n; stack.append(j)
    return lab, n

def detail(name, size=512, dip=0.0, radius=12, step=0.0, light=0.0, close=0, min_seam=80, dark=0.45, band=0.82, levels=4, var=0.3, min_area=60):
    """the seams: dip — the share of the area that's deepest below the height around (within radius px: grooves,
    mortar); step — the share where the height jumps most (the edges between boards or slabs at different heights);
    light — the share that's lightest against the photo around (within radius: pale mortar between dark stones);
    close: seam pixels grown that many px and shrunk back (gaps in a line joined); min_seam: smaller bits of seam
    than that (px) dropped (specks, not lines). dark: a seam's brightness against
    a face, band: the edge along it; levels / var: the faces' tones, in that many steps over that range. Worked at
    the photo's size (1K), then made size² """
    colI = load(name, 'Color'); dispI = load(name, 'Displacement').resize(colI.size, Image.LANCZOS)
    col = np.asarray(colI, np.float32)
    hI = wrap_filter(dispI, lambda b: b.filter(ImageFilter.GaussianBlur(1)))
    h = np.asarray(hI, np.float32)
    seam = np.zeros(h.shape, bool)
    if dip:
        around = np.asarray(wrap_filter(hI, lambda b: b.filter(ImageFilter.GaussianBlur(radius))), np.float32)
        d = h - around; seam |= d < np.percentile(d, dip * 100)
    if step:
        g = np.hypot(np.roll(h, -1, 1) - np.roll(h, 1, 1), np.roll(h, -1, 0) - np.roll(h, 1, 0))
        seam |= g > np.percentile(g, 100 - step * 100)
    if light:
        cb = wrap_filter(colI, lambda b: b.filter(ImageFilter.GaussianBlur(2)))
        around = np.asarray(wrap_filter(cb, lambda b: b.filter(ImageFilter.GaussianBlur(radius))), np.float32)
        d = np.asarray(cb, np.float32) - around; seam |= d > np.percentile(d, 100 - light * 100)
    sm = Image.fromarray((seam * 255).astype(np.uint8))
    if close: sm = wrap_filter(sm, lambda b: b.filter(ImageFilter.MaxFilter(2 * close + 1)).filter(ImageFilter.MinFilter(2 * close + 1)))
    sm = wrap_filter(sm, lambda b: b.filter(ImageFilter.MedianFilter(3)))  # (no specks)
    is_seam = np.asarray(sm) > 127
    sl, sn = labels(is_seam); sc = np.bincount(sl.ravel(), minlength=sn + 1); sc[0] = 1 << 30
    is_seam &= sc[sl] >= min_seam
    sm = Image.fromarray((is_seam * 255).astype(np.uint8))
    lab, n = labels(~is_seam)
    counts = np.bincount(lab.ravel(), minlength=n + 1)
    means = np.bincount(lab.ravel(), weights=col.ravel(), minlength=n + 1) / np.maximum(counts, 1)
    big = counts >= min_area; big[0] = False
    m = means[big]; lo, hi = np.percentile(m, (5, 95)) if m.size else (0, 1)
    t = np.clip((means - lo) / max(hi - lo, 1e-6), 0, 1)
    t = np.round(t * (levels - 1)) / (levels - 1)  # (hard steps: cel)
    tone = 1 - var + var * t
    tone[~big] = 1 - var / 2  # (slivers: the middle tone)
    v = tone[lab]
    edge = np.asarray(wrap_filter(sm, lambda b: b.filter(ImageFilter.MaxFilter(7)))) > 127
    v = np.where(is_seam, dark, np.where(edge, v * band, v))
    a = 0.5 * v / v.mean()  # mean ½: the shader maps it to a multiplier around 1
    im = Image.fromarray((np.clip(a, 0, 1) * 255).astype(np.uint8))
    return im.resize((size, size), Image.LANCZOS)  # (the downsizing: a touch soft, no shimmer)

# (name in the game ← the ambientCG material)
detail('WoodSiding008', dip=0.14, radius=6, close=1, dark=0.3, band=0.75, var=0.35).save(os.path.join(out, 'build-boards.png'))
detail('Planks037A', step=0.07, close=2, dark=0.35, band=0.78, var=0.32).save(os.path.join(out, 'build-planks.png'))
detail('WoodSiding013', dip=0.12, radius=28).save(os.path.join(out, 'build-shingles.png'))
detail('Bricks089', light=0.24, radius=40, close=3, var=0.35, min_seam=400).save(os.path.join(out, 'build-stone.png'))
detail('PavingStones128', step=0.06, close=2, min_seam=300).save(os.path.join(out, 'build-flags.png'))
detail('RoofingTiles003', dip=0.14, radius=16).save(os.path.join(out, 'build-slate.png'))
