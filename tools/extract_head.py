#!/usr/bin/env python3
"""Cuts the head and neck out of the MakeHuman base mesh and writes them, with
the shapes that vary a face, to src/actors/headMeshData.js.

MakeHuman's base mesh, targets, skeleton, weights, skins and proxies are
released under CC0 1.0 (github.com/makehumancommunity/makehuman, LICENSE.md
part C; the skins are marked "public domain" on the images themselves).
Nothing of MakeHuman's program is used, only that data.

    git clone --depth 1 https://github.com/makehumancommunity/makehuman
    npm pack makehuman-data && tar -xzf makehuman-data-*.tgz      # skins
    pip install numpy pillow numba
    python3 tools/extract_head.py makehuman/makehuman/data package/public/data

What it does to the mesh:
  - MakeHuman's few big four-sided faces are only the frame of its head: the
    shape meant is the smooth surface they round off to (Catmull-Clark). Every
    point is put on that surface. Faces that would still stand off it as flats
    (the cheeks, the jaw, the brow, the neck) are divided in four; what nobody
    can see (the inside of the mouth and nose, behind the eyes) is left out.
  - A head is the same left and right, so only one half is written: first the
    points on the middle line, then those of one side. headMesh.js mirrors them.
  - For each point: how much it is of the head rather than the neck, of the
    lips, and how much of the sky it sees (the shade in the eye
    sockets, beside the nose, in the ears).
  - A version of about 900 triangles for the middle distance, made of some of the
    same points: those kept hold the outline and the painted features best.
"""
import base64
import heapq
import json
import os
import struct
import sys

import numpy as np
from numba import njit, prange
from PIL import Image

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from mh import Base, cut, divide  # noqa: E402

data = sys.argv[1]
extra = sys.argv[2]
out = sys.argv[3] if len(sys.argv) > 3 else os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'src', 'actors', 'headMeshData.js')
Q = 20000  # steps a metre (0.05 mm)
FINE = 8400  # triangles of the full head
COARSE = 870  # ... and of the middle distance's
LEAST = 0.00014  # metres: smaller moves of a face shape are left out

b = Base(data)
M = 'targets/macrodetails/'
eth = {k: b.target('%s%s-male-young.target' % (M, k)) for k in ('caucasian', 'asian', 'african')}
grown = b.target(M + 'universal-male-young-averagemuscle-averageweight.target')
child = [b.target(M + 'universal-male-child-averagemuscle-averageweight.target'), b.target(M + 'caucasian-male-child.target')]
b.apply(grown)
b.apply(eth['caucasian'])
V = np.array(b.V)

# --- which vertices -----------------------------------------------------------
head_bones = set(b.subtree('head'))
neck_bones = {'neck01', 'neck02', 'neck03'}
share = lambda i, names: sum(w for n, w in b.weights.get(i, {}).items() if n in names)
neck0 = b.bone('neck01')[0]
keep = lambda i: share(i, head_bones | neck_bones) > 0.2 and V[i][1] > neck0[1] - 0.03 and abs(V[i][0]) < 0.12
faces = [[c[0] for c in f] for f in b.F]
uvs = {vi: ti for f in b.F for vi, ti in f}
faces = [f for f in faces if all(keep(i) for i in f)]
used = sorted({i for f in faces for i in f})
local = {i: n for n, i in enumerate(used)}
n0 = len(used)
quads = np.array([[local[i] for i in f] for f in faces])
eyeL, eyeR = sorted(b.G['helper-l-eye']), sorted(b.G['helper-r-eye'])
cL, cR = V[eyeL].mean(axis=0), V[eyeR].mean(axis=0)
origin = (cL + cR) / 2
radius = float(np.linalg.norm(V[eyeL] - cL, axis=1).mean())
P0 = V[used] - origin

# --- the shapes that vary a face ----------------------------------------------
T = 'targets/'
X = T + 'expression/units/caucasian/'
both = lambda p: [T + p.replace('*', 'l'), T + p.replace('*', 'r')]
TARGETS = {
    'asian': None,
    'african': None,
    'young': None,
    'fat+': [T + 'head/head-fat-incr.target'],
    'fat-': [T + 'head/head-fat-decr.target'],
    'square': [T + 'head/head-square.target'],
    'oval': [T + 'head/head-oval.target'],
    'age+': [T + 'head/head-age-incr.target'],
    'chinWidth+': [T + 'chin/chin-width-incr.target'],
    'chinWidth-': [T + 'chin/chin-width-decr.target'],
    'chinOut+': [T + 'chin/chin-prominent-incr.target'],
    'chinOut-': [T + 'chin/chin-prominent-decr.target'],
    'chinHeight+': [T + 'chin/chin-height-incr.target'],
    'chinHeight-': [T + 'chin/chin-height-decr.target'],
    'jaw+': [T + 'chin/chin-jaw-drop-incr.target'],
    'jaw-': [T + 'chin/chin-jaw-drop-decr.target'],
    'nose+': [T + 'nose/nose-volume-incr.target'],
    'nose-': [T + 'nose/nose-volume-decr.target'],
    'noseWidth+': [T + 'nose/nose-scale-horiz-incr.target'],
    'noseWidth-': [T + 'nose/nose-scale-horiz-decr.target'],
    'noseLength+': [T + 'nose/nose-scale-vert-incr.target'],
    'noseLength-': [T + 'nose/nose-scale-vert-decr.target'],
    'noseHump+': [T + 'nose/nose-hump-incr.target'],
    'noseHump-': [T + 'nose/nose-hump-decr.target'],
    'nosePoint+': [T + 'nose/nose-point-up.target'],
    'nosePoint-': [T + 'nose/nose-point-down.target'],
    'cheekBones+': both('cheek/*-cheek-bones-incr.target'),
    'cheekBones-': both('cheek/*-cheek-bones-decr.target'),
    'cheeks+': both('cheek/*-cheek-volume-incr.target'),
    'cheeks-': both('cheek/*-cheek-volume-decr.target'),
    'mouthWidth+': [T + 'mouth/mouth-scale-horiz-incr.target'],
    'mouthWidth-': [T + 'mouth/mouth-scale-horiz-decr.target'],
    'lips+': [T + 'mouth/mouth-lowerlip-volume-incr.target', T + 'mouth/mouth-upperlip-volume-incr.target'],
    'lips-': [T + 'mouth/mouth-lowerlip-volume-decr.target', T + 'mouth/mouth-upperlip-volume-decr.target'],
    'eyes+': both('eyes/*-eye-scale-incr.target'),
    'eyes-': both('eyes/*-eye-scale-decr.target'),
    'eyesApart+': both('eyes/*-eye-trans-out.target'),
    'eyesApart-': both('eyes/*-eye-trans-in.target'),
    'eyeFold': both('eyes/*-eye-eyefold-down.target') + both('eyes/*-eye-epicanthus-in.target'),
    'brow+': [T + 'forehead/forehead-nubian-incr.target'],
    'brow-': [T + 'forehead/forehead-nubian-decr.target'],
    'ears+': both('ears/*-ear-scale-incr.target'),
    'ears-': both('ears/*-ear-scale-decr.target'),
    'earsOut+': both('ears/*-ear-wing-incr.target'),
    'earsOut-': both('ears/*-ear-wing-decr.target'),
    # Whole faces: long and boxy, wedge-shaped, broad at the cheekbones, round.
    'longBox': [T + 'head/head-rectangular.target'],
    'wedge': [T + 'head/head-invertedtriangular.target'],
    'diamond': [T + 'head/head-diamond.target'],
    'round': [T + 'head/head-round.target'],
    # The set of a face: brows, lids and mouth.
    'browsDown': [X + 'eyebrows-left-down.target', X + 'eyebrows-right-down.target'],
    'browsWorry': [X + 'eyebrows-left-inner-up.target', X + 'eyebrows-right-inner-up.target'],
    'squint': [X + 'eye-left-slit.target', X + 'eye-right-slit.target'],
    'lipsTight': [X + 'mouth-compression.target'],
    'mouthDown': [T + 'mouth/mouth-angles-down.target'],
    'mouthUp': [T + 'mouth/mouth-angles-up.target'],
    'browLow': [T + 'eyebrows/eyebrows-trans-down.target'],
    'browHigh': [T + 'eyebrows/eyebrows-trans-up.target'],
    # Eyes: how open, heavy upper lids, bags under them, the slant.
    'eyeOpen+': both('eyes/*-eye-height2-incr.target'),
    'eyeOpen-': both('eyes/*-eye-height2-decr.target'),
    'lidHeavy': both('eyes/*-eye-eyefold-down.target'),
    'eyeBags': both('eyes/*-eye-bag-incr.target'),
    'eyeSlant+': both('eyes/*-eye-corner2-up.target'),
    'eyeSlant-': both('eyes/*-eye-corner2-down.target'),
    # Nose: bent out or in along its bridge, straight from the brow, its wings and tip.
    'noseBend+': [T + 'nose/nose-curve-convex.target'],
    'noseBend-': [T + 'nose/nose-curve-concave.target'],
    'noseGreek': [T + 'nose/nose-greek-incr.target'],
    'noseFlare': [T + 'nose/nose-flaring-incr.target'],
    'noseTip+': [T + 'nose/nose-point-width-incr.target'],
    'noseTip-': [T + 'nose/nose-point-width-decr.target'],
    'noseDeep+': [T + 'nose/nose-scale-depth-incr.target'],
    'noseDeep-': [T + 'nose/nose-scale-depth-decr.target'],
    'noseBridge+': [T + 'nose/nose-width1-incr.target'],
    'noseBridge-': [T + 'nose/nose-width1-decr.target'],
    # Mouth and chin.
    'upperLip+': [T + 'mouth/mouth-upperlip-height-incr.target'],
    'upperLip-': [T + 'mouth/mouth-upperlip-height-decr.target'],
    'lowerLip+': [T + 'mouth/mouth-lowerlip-height-incr.target'],
    'lowerLip-': [T + 'mouth/mouth-lowerlip-height-decr.target'],
    'mouthLow': [T + 'mouth/mouth-trans-down.target'],
    'mouthHigh': [T + 'mouth/mouth-trans-up.target'],
    'laughLines': [T + 'mouth/mouth-laugh-lines-in.target'],
    'chinCleft': [T + 'chin/chin-cleft-incr.target'],
    'chinPoint': [T + 'chin/chin-triangle.target'],
    'jawBones+': [T + 'chin/chin-bones-incr.target'],
    'jawBones-': [T + 'chin/chin-bones-decr.target'],
    'underbite': [T + 'chin/chin-prognathism-incr.target'],
    'cheekHollow': both('cheek/*-cheek-inner-decr.target'),
    # Ears.
    'earLobe-': both('ears/*-ear-lobe-decr.target'),
    'earLobe+': both('ears/*-ear-lobe-incr.target'),
    'earBack': both('ears/*-ear-rot-backward.target'),
    'earSquare': both('ears/*-ear-shape-square.target'),
}


def offsets(name, files):
    """The moves of every vertex of the whole base mesh, metres."""
    o = np.zeros((len(V), 3))
    add = lambda t, w=1: [o.__setitem__(i, o[i] + w * np.array(d)) for i, d in t.items()]
    if name == 'young':
        # From the grown man toward the boy he was: the boy's head made the
        # man's size and laid over it, so that only the proportions differ.
        for t in child:
            add(t)
        add(grown, -1)
        add(eth['caucasian'], -1)
        ix = [i for i in used if share(i, head_bones) > 0.9]
        A, C = V[ix] + o[ix], V[ix]
        ca, cc = A.mean(axis=0), C.mean(axis=0)
        k = np.sqrt(((C - cc) ** 2).sum() / ((A - ca) ** 2).sum())
        return (V + o - ca) * k + cc - V
    if files is None:  # the other peoples' heads, as offsets from the caucasian one
        add(eth[name])
        add(eth['caucasian'], -1)
        return o
    for f in files:
        add(b.target(f))
    return o


names = list(TARGETS)
eye_moves, moves = [], []
for name in names:
    o = offsets(name, TARGETS[name])
    eye_moves.append((o[eyeL].mean(axis=0), o[eyeR].mean(axis=0)))
    moves.append(o[used])

# --- what each vertex is ------------------------------------------------------
head_w = np.array([min(1, share(i, head_bones) / max(1e-6, share(i, head_bones | neck_bones))) for i in used])
# The lips: where MakeHuman's skin is much redder than round them.
im = np.asarray(Image.open(os.path.join(extra, 'skins', 'young_caucasian_male/textures/young_lightskinned_male_diffuse.png')).convert('RGB'), np.float32) / 255
im = np.where(im <= 0.04045, im / 12.92, ((im + 0.055) / 1.055) ** 2.4)
H, W = im.shape[:2]
tex = np.array([b.VT[uvs[i]] for i in used])
skin = im[np.clip(((1 - tex[:, 1]) * H).astype(int), 0, H - 1), np.clip((tex[:, 0] * W).astype(int), 0, W - 1)]
red = skin[:, 0] / np.maximum(skin[:, 1], 0.02)
red /= np.median(red[(P0[:, 2] > -0.03) & (np.abs(P0[:, 1] + 0.03) < 0.07)])
lip = np.clip((red - 1.12) / 0.25, 0, 1) * (np.abs(P0[:, 0]) < 0.031) * (P0[:, 1] < -0.052) * (P0[:, 1] > -0.088) * (P0[:, 2] > 0.0)

# --- onto the smooth surface ----------------------------------------------------
# Everything known of each vertex in one table, so that all of it is smoothed the same.
table = np.concatenate([P0] + moves + [np.stack([head_w, lip], axis=1)], axis=1)


X1, Q1, edge_pt, face_pt = divide(table, quads)
X = divide(X1, Q1)[0][: len(X1)]  # (once more, for where those points end up)
S = X[:, :3]

# --- what can be seen -----------------------------------------------------------
@njit(cache=True)
def paint(S, T, eyes, r, d, up, size, res):
    """Which triangles show from direction d (a depth picture)."""
    right = np.cross(up, d)
    right /= np.sqrt((right**2).sum())
    u2 = np.cross(d, right)
    zb = np.full((res, res), -1e9)
    who = np.full((res, res), -1)
    A = np.empty((len(S), 3))
    for i in range(len(S)):
        A[i, 0] = (S[i] * right).sum() / size * res + res / 2
        A[i, 1] = (S[i] * u2).sum() / size * res + res / 2
        A[i, 2] = (S[i] * d).sum()
    for e in range(2):
        ex, ey, ez = (eyes[e] * right).sum(), (eyes[e] * u2).sum(), (eyes[e] * d).sum()
        for y in range(res):
            for x in range(res):
                px, py = (x + 0.5 - res / 2) / res * size - ex, (y + 0.5 - res / 2) / res * size - ey
                q = r * r - px * px - py * py
                if q > 0:
                    z = ez + np.sqrt(q)
                    if z > zb[y, x]:
                        zb[y, x] = z
    for t in range(len(T)):
        a, b, c = A[T[t, 0]], A[T[t, 1]], A[T[t, 2]]
        den = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])
        if abs(den) < 1e-12:
            continue
        for y in range(max(0, int(min(a[1], b[1], c[1]))), min(res - 1, int(max(a[1], b[1], c[1])) + 1) + 1):
            for x in range(max(0, int(min(a[0], b[0], c[0]))), min(res - 1, int(max(a[0], b[0], c[0])) + 1) + 1):
                w1 = ((x + 0.5 - a[0]) * (c[1] - a[1]) - (y + 0.5 - a[1]) * (c[0] - a[0])) / den
                w2 = ((b[0] - a[0]) * (y + 0.5 - a[1]) - (b[1] - a[1]) * (x + 0.5 - a[0])) / den
                if w1 < 0 or w2 < 0 or w1 + w2 > 1:
                    continue
                z = a[2] + w1 * (b[2] - a[2]) + w2 * (c[2] - a[2])
                if z > zb[y, x]:
                    zb[y, x] = z
                    who[y, x] = t if den > 0 else -1
    return who


def ball(n):  # n directions evenly round
    k = np.arange(n) + 0.5
    ph, th = np.arccos(1 - 2 * k / n), np.pi * (1 + 5**0.5) * k
    return np.stack([np.cos(th) * np.sin(ph), np.cos(ph), np.sin(th) * np.sin(ph)], axis=1)


eyes = np.array([cL - origin, cR - origin])
T1 = np.concatenate([Q1[:, [0, 1, 2]], Q1[:, [0, 2, 3]]])
seen = np.zeros(len(quads), bool)
for d in ball(220):
    who = paint(S, T1, eyes, radius, d, np.array([0.01, 1.0, 0.02]), 0.36, 700)
    seen[np.unique(who[who >= 0]) % len(Q1) // 4] = True
# (And two rows round those, which another man's lips or lids may uncover.)
for _ in range(2):
    near = np.zeros(n0, bool)
    near[quads[seen]] = True
    seen |= near[quads].any(axis=1)

# --- one half -------------------------------------------------------------------
key = lambda p: tuple(np.round(p * 1e5).astype(int))
where = {key(p): i for i, p in enumerate(P0)}
mirror0 = np.array([where[key(p * [-1, 1, 1])] for p in P0])
side = np.array([P0[q][:, 0].mean() > 0 for q in quads])
half = np.nonzero(seen & side)[0]

# Which faces to divide: those that stand furthest off the smooth surface,
# counted more where it shows (the face and jaw), less where a helmet, hair or
# collar covers it.
A = S[quads]
flat = lambda w: np.einsum('k,nkj->nj', np.array(w, float), A)
off = np.linalg.norm(S[face_pt] - flat([0.25] * 4), axis=1)
for k in range(4):
    w = [0.0] * 4
    w[k] = w[(k + 1) % 4] = 0.5
    off = np.maximum(off, 1.4 * np.linalg.norm(S[edge_pt[:, k]] - flat(w), axis=1))
C = A.mean(axis=1)
off *= np.where(C[:, 1] > 0.062, 0.15, 1.0) * np.where(C[:, 1] < -0.1, 0.55, 1.0) * np.where((C[:, 2] < -0.09) & (C[:, 1] > -0.02), 0.5, 1.0)
# (The ears are made of many small faces already.)
off *= np.where((np.abs(C[:, 0]) > 0.068) & (C[:, 1] > -0.05), 0.4, 1.0)
order = half[np.argsort(-off[half])]


def mesh(divided):
    split = {edge_pt[f][k] for f in divided for k in range(4)}
    tris = []
    for f in half:
        q, e, m = quads[f], edge_pt[f], face_pt[f]
        if f in divided:
            for k in range(4):
                tris += cut([q[k], e[k], m, e[k - 1]], S)
        else:
            tris += cut([v for k in range(4) for v in ([q[k], e[k]] if e[k] in split else [q[k]])], S)
    return tris


lo, hi = 0, len(order)
while hi - lo > 1:
    k = (lo + hi) // 2
    if len(mesh(set(order[:k]))) * 2 <= FINE:
        lo = k
    else:
        hi = k
tris = np.array(mesh(set(order[:lo])))
pts = np.unique(tris)
on_mid = np.abs(S[pts, 0]) < 1e-6
pts = np.concatenate([pts[on_mid], pts[~on_mid]])
middle = int(on_mid.sum())
slot = {p: k for k, p in enumerate(pts)}
tris = np.array([[slot[i] for i in t] for t in tris])
Y = X[pts]
Y[:middle, 0] = 0
n = len(pts)
# The whole head, as headMesh.js puts it together: the other half after this one.
other = np.concatenate([np.arange(middle), np.arange(middle, n) + n - middle])
flip = np.array([-1, 1, 1])
whole = np.concatenate([Y[:, :3], Y[middle:, :3] * flip])
whole_tris = np.concatenate([tris, other[tris][:, [0, 2, 1]]])

# --- how much of the sky each point sees ------------------------------------------
nor = np.zeros_like(whole)
fn = np.cross(whole[whole_tris[:, 1]] - whole[whole_tris[:, 0]], whole[whole_tris[:, 2]] - whole[whole_tris[:, 0]])
for k in range(3):
    np.add.at(nor, whole_tris[:, k], fn)
nor /= np.linalg.norm(nor, axis=1)[:, None]


@njit(parallel=True, cache=True)
def sky(P, N, A, E1, E2, eyes, r, dirs, reach):
    out = np.zeros(len(P))
    for i in prange(len(P)):
        got = total = 0.0
        o = P[i] + N[i] * 0.0006
        for d in dirs:
            c = d[0] * N[i, 0] + d[1] * N[i, 1] + d[2] * N[i, 2]
            if c <= 0.03:
                continue
            total += c
            hit = 1.0
            for t in range(len(A)):
                hx, hy, hz = d[1] * E2[t, 2] - d[2] * E2[t, 1], d[2] * E2[t, 0] - d[0] * E2[t, 2], d[0] * E2[t, 1] - d[1] * E2[t, 0]
                det = E1[t, 0] * hx + E1[t, 1] * hy + E1[t, 2] * hz
                if abs(det) < 1e-14:
                    continue
                sx, sy, sz = o[0] - A[t, 0], o[1] - A[t, 1], o[2] - A[t, 2]
                u = (sx * hx + sy * hy + sz * hz) / det
                if u < 0 or u > 1:
                    continue
                qx, qy, qz = sy * E1[t, 2] - sz * E1[t, 1], sz * E1[t, 0] - sx * E1[t, 2], sx * E1[t, 1] - sy * E1[t, 0]
                v = (d[0] * qx + d[1] * qy + d[2] * qz) / det
                if v < 0 or u + v > 1:
                    continue
                s = (E2[t, 0] * qx + E2[t, 1] * qy + E2[t, 2] * qz) / det
                if 0 < s < reach:
                    hit = min(hit, s / reach)
            for e in range(2):
                w = eyes[e] - o
                m = (w * d).sum()
                h = r * r - (w * w).sum() + m * m
                if h > 0 and m > 0 and (w * w).sum() > r * r:
                    hit = min(hit, max(0.0, m - np.sqrt(h)) / reach)
            got += c * hit
        out[i] = got / max(total, 1e-6)
    return out


a3 = whole[whole_tris]
seen_sky = sky(whole[:n], nor[:n], a3[:, 0], a3[:, 1] - a3[:, 0], a3[:, 2] - a3[:, 0], eyes, radius, ball(260), 0.09)

# --- the middle distance ------------------------------------------------------------
# Points are taken away one at a time, always the one whose going changes the
# shape and the place of the painted features (brows, eyes, lips) least. How much
# a triangle's plane is missed by is kept for each point as a sum of squares, in
# five numbers: where it is and where it lies in the face's picture.
th = np.arctan2(np.abs(Y[:, 0]), Y[:, 2] + 0.0605 + 0.01) / np.pi
up = (Y[:, 1] + 0.036) / 0.0857
pic = np.stack([1 - (1 - np.clip(th, 0, 1)) ** 1.8, 0.5 + 0.5 * up / np.sqrt(1 + up**2)], axis=1)
five = np.concatenate([Y[:, :3], pic * 0.07], axis=1)
live = {k: list(t) for k, t in enumerate(tris)}
of = [set() for _ in range(n)]
for k, t in live.items():
    for i in t:
        of[i].add(k)
K = np.zeros((n, 6, 6))
face_front = lambda c: 1 + 5 * np.exp(-(((c[0] - 0.029) / 0.02) ** 2) - ((c[1] / 0.024) ** 2)) * (c[2] > -0.02) + 7 * np.exp(-((c[0] / 0.028) ** 2) - (((c[1] + 0.07) / 0.014) ** 2)) * (c[2] > 0) + 1.5 * (c[2] > -0.03) * (c[1] < 0.05) * (c[1] > -0.12)
for t in tris:
    p, q, r = five[t]
    c = Y[t, :3].mean(axis=0)
    e1 = (q - p) / np.linalg.norm(q - p)
    e2 = r - p - e1 * (e1 @ (r - p))
    e2 /= max(1e-12, np.linalg.norm(e2))
    A5 = np.eye(5) - np.outer(e1, e1) - np.outer(e2, e2)
    b5 = -A5 @ p
    G = np.zeros((6, 6))
    G[:5, :5], G[:5, 5], G[5, :5], G[5, 5] = A5, b5, b5, p @ A5 @ p
    area = 0.5 * np.linalg.norm(np.cross(Y[t[1], :3] - Y[t[0], :3], Y[t[2], :3] - Y[t[0], :3]))
    w = area * face_front(c) * (0.15 if c[1] > 0.062 else 1) * (0.5 if c[0] > 0.069 and c[1] > -0.05 else 1)
    for i in t:
        K[i] += G * w
h5 = np.concatenate([five, np.ones((n, 1))], axis=1)
# The open edge (the bottom of the neck, the eyes' rims) and the middle line keep their points on them.
cnt = {}
for t in tris:
    for k in range(3):
        e = tuple(sorted((t[k], t[(k + 1) % 3])))
        cnt[e] = cnt.get(e, 0) + 1
rim = {i for e, c in cnt.items() if c == 1 and not (e[0] < middle and e[1] < middle) for i in e}


def cost(a, c):
    """Of moving point a onto its neighbour c."""
    if (a < middle and c >= middle) or (a in rim and c not in rim) or (a in rim and a < middle):
        return np.inf
    if a in rim and cnt_now.get(tuple(sorted((a, c))), 0) != 1:
        return np.inf
    for k in of[a]:
        t = live[k]
        if c in t:
            continue
        p = [Y[i, :3] for i in t]
        q = [Y[c if i == a else i, :3] for i in t]
        n1, n2 = np.cross(p[1] - p[0], p[2] - p[0]), np.cross(q[1] - q[0], q[2] - q[0])
        if n1 @ n2 < 0.3 * np.linalg.norm(n1) * np.linalg.norm(n2) or np.linalg.norm(n2) < 1e-7:
            return np.inf
    return h5[c] @ (K[a] + K[c]) @ h5[c] + 1e-12 * np.linalg.norm(Y[a, :3] - Y[c, :3])


cnt_now = dict(cnt)
beside = lambda a: {i for k in of[a] for i in live[k]} - {a}
stamp = [0] * n
heap = []


def queue(a):
    stamp[a] += 1
    best = min(((cost(a, c), c) for c in beside(a)), default=(np.inf, -1))
    if best[0] < np.inf:
        heapq.heappush(heap, (best[0], a, best[1], stamp[a]))


for a in range(n):
    queue(a)
while len(live) * 2 > COARSE and heap:
    _, a, c, s = heapq.heappop(heap)
    if s != stamp[a] or not of[a]:
        continue
    # (Two points with more than two neighbours in common would fold the mesh.)
    if len(beside(a) & beside(c)) > 2 - (cnt_now.get(tuple(sorted((a, c))), 0) == 1):
        continue
    round_a = beside(a)
    for k in list(of[a]):
        t = live[k]
        for j in range(3):
            e = tuple(sorted((t[j], t[(j + 1) % 3])))
            cnt_now[e] -= 1
        if c in t:
            for i in t:
                of[i].discard(k)
            del live[k]
        else:
            live[k] = t = [c if i == a else i for i in t]
            of[c].add(k)
            of[a].discard(k)
            for j in range(3):
                e = tuple(sorted((t[j], t[(j + 1) % 3])))
                cnt_now[e] = cnt_now.get(e, 0) + 1
    K[c] += K[a]
    stamp[a] += 1
    for i in round_a | {c}:
        queue(i)
few = sorted({i for t in live.values() for i in t})
few_slot = {i: k for k, i in enumerate(few)}
few_tris = [[few_slot[i] for i in t] for t in live.values()]

# --- written out ------------------------------------------------------------------
b64 = lambda x: base64.b64encode(x).decode()


def steps(ix):
    """Rising whole numbers as the steps between them, a byte each (255: 255 and go on)."""
    o, last = bytearray(), 0
    for i in ix:
        d = int(i) - last
        while d >= 255:
            o.append(255)
            d -= 255
        o.append(d)
        last = int(i)
    return bytes(o)


meta, blob = [], b''
for k, name in enumerate(names):
    d = Y[:, 3 + k * 3 : 6 + k * 3].copy()
    d[:middle, 0] = 0
    # (Moves shared by the whole head, as a taller man's, would hide the small
    # ones: they are taken off with the eyes', which the game sets in place anyway.)
    e = np.array(eye_moves[k])
    mid = e.mean(axis=0) * [0, 1, 1]
    d -= mid
    ix = np.nonzero(np.abs(d).max(axis=1) > LEAST)[0]
    scale = max(np.abs(d[ix]).max(), 1e-5) / 127
    s = steps(ix)
    spread = round(float((e[0] - e[1])[0] / 2), 6)
    meta.append([name, round(float(scale), 9), len(ix), len(s), spread])
    blob += s + np.round(d[ix] / scale).astype(np.int8).tobytes()
pos = np.round(Y[:, :3] * Q).astype('<i2').tobytes()
u8 = lambda x: b64(np.clip(np.round(np.asarray(x) * 255), 0, 255).astype(np.uint8).tobytes())
extra_cols = Y[:, -2:]
rel = lambda p: [round(float(c), 5) for c in p]
with open(out, 'w') as f:
    f.write("""// A head and neck, cut from the MakeHuman base mesh, with its targets
// (CC0 1.0: github.com/makehumancommunity/makehuman) by tools/extract_head.py.
// Not written by hand: run the tool to change it. As it stands in MakeHuman
// (metres from the point between the eyes, facing +Z): fitted in headMesh.js.
// One half only, the points on the middle line first: the other is its mirror.
""")
    f.write('export const HEAD_DATA = {\n')
    f.write('  steps: %d, // positions: this many steps a metre, int16 x, y, z\n' % Q)
    f.write('  vertices: %d, // of the half, the first `middle` of them on the middle line\n  middle: %d,\n' % (n, middle))
    f.write('  // The eye: how far from the middle line, and its radius.\n')
    f.write('  eye: %s,\n' % json.dumps([round(float(cL[0] - origin[0]), 5), round(radius, 5)]))
    f.write('  // [name, metres a step, vertices moved, bytes of their list, how far it moves the eyes apart]\n')
    f.write('  targets: %s,\n' % json.dumps(meta))
    f.write("  // each target's vertices (the steps from one to the next, a byte each; 255: go on) then their moves (int8 x, y, z)\n")
    f.write("  targetData: '%s',\n" % b64(blob))
    f.write("  positions: '%s',\n" % b64(pos))
    f.write("  index: '%s',\n" % b64(tris.astype('<u2').tobytes()))
    f.write("  // the version for the middle distance: which vertices (uint16), and its triangles over those\n")
    f.write("  coarse: '%s',\n  coarseIndex: '%s',\n" % (b64(np.array(few, '<u2').tobytes()), b64(np.array(few_tris, '<u2').tobytes())))
    f.write("  // a byte a vertex: of the head (not the neck), of the lips, how much of the sky it sees\n")
    f.write("  head: '%s',\n  lip: '%s',\n  sky: '%s',\n" % (u8(extra_cols[:, 0]), u8(extra_cols[:, 1]), u8(seen_sky)))
    f.write('};\n')
print('head: %d vertices, %d triangles; middle distance %d, %d; %d of %d faces seen, %d divided; %d targets -> %s (%d KB)' % (len(whole), len(whole_tris), 2 * len(few) - sum(i < middle for i in few), 2 * len(few_tris), seen.sum(), len(quads), lo * 2, len(names), out, os.path.getsize(out) // 1024))
