#!/usr/bin/env python3
"""Cuts the right hand and forearm out of the MakeHuman base mesh and writes
them, with their bones and skin weights, to src/actors/handMeshData.js.

The MakeHuman base mesh, its targets, skeleton and weights are released under
CC0 1.0 (https://github.com/makehumancommunity/makehuman, LICENSE.md part C).
Nothing of MakeHuman's program is used, only that data.

    git clone --depth 1 https://github.com/makehumancommunity/makehuman
    pip install numpy
    python3 tools/extract_hand.py makehuman/makehuman/data

They are those of a young man of average build, a little more muscular, every
point put on the smooth surface MakeHuman's four-sided faces round off to, and
the big faces of the forearm divided in four. The hand (with a few centimetres
of forearm, inside a cuff) comes first, then what a rolled-up sleeve shows
besides. Written as it stands in MakeHuman (metres, relative to the wrist
joint); fitting it to the game's hand joints is done in the game
(src/actors/handMesh.js), so the game's hand can change without running this
again.
"""
import base64
import json
import os
import struct
import sys

import numpy as np

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from mh import Base, cut, divide  # noqa: E402

data = sys.argv[1] if len(sys.argv) > 1 else 'makehuman/makehuman/data'
out = sys.argv[2] if len(sys.argv) > 2 else os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'src', 'actors', 'handMeshData.js')

FINGERS = ['finger%d-%d.R' % (f, k) for f in range(1, 6) for k in range(1, 4)]
BONES = ['wrist.R', 'lowerarm02.R', 'metacarpal1.R', 'metacarpal2.R', 'metacarpal3.R', 'metacarpal4.R'] + FINGERS
HAND = set(BONES) - {'lowerarm02.R'}
STUB = 0.045  # metres of forearm that come with the hand (inside the cuff)
MUSCLE = 0.3

b = Base(data)
M = 'targets/macrodetails/'
average = b.target(M + 'universal-male-young-averagemuscle-averageweight.target')
b.apply(average)
b.apply(b.target(M + 'caucasian-male-young.target'))
b.apply(b.target(M + 'universal-male-young-maxmuscle-averageweight.target'), MUSCLE)
b.apply(average, -MUSCLE)
V = np.array(b.V)
heads = {n: np.array(b.bone(n)[0]) for n in BONES + ['lowerarm01.R']}
tails = {n: np.array(b.bone(n)[1]) for n in BONES}
wrist = heads['wrist.R']
elbow = heads['lowerarm01.R']
long = np.linalg.norm(elbow - wrist)


# Everything not of the hand counts as forearm.
def classes(i):
    o = {}
    for bone, w in b.weights.get(i, {}).items():
        n = bone if bone in HAND else 'lowerarm02.R'
        o[n] = o.get(n, 0) + w
    return o


hand_weight = lambda i: sum(w for n, w in classes(i).items() if n in HAND)
up = (elbow - wrist) / long
above = lambda i: float((V[i] - wrist) @ up)  # metres above the wrist joint, along the forearm
near = lambda i: np.linalg.norm(V[i] - wrist - up * min(long, max(0, above(i)))) < 0.09 or np.linalg.norm(V[i] - wrist) < 0.25

F = [[c[0] for c in f] for f in b.F]
faces = [f for f in F if all(near(i) for i in f) and all(above(i) < long + 0.01 for i in f)]
of_hand = [all(hand_weight(i) > 0.02 or above(i) < STUB for i in f) and all(above(i) < STUB + 0.02 for i in f) for f in faces]
used = sorted({i for f in faces for i in f})
local = {i: n for n, i in enumerate(used)}
quads = np.array([[local[i] for i in f] for f in faces])

# --- onto the smooth surface ---------------------------------------------------
W = np.array([[classes(i).get(n, 0) for n in BONES] for i in used])
X1, Q1, edge_pt, face_pt = divide(np.concatenate([V[used] - wrist, W], axis=1), quads)
X = divide(X1, Q1)[0][: len(X1)]
S = X[:, :3]
# (The forearm's faces are far bigger than the hand's: one that would stand 1 mm or more off it as a flat is divided.)
stands_off = lambda f: max(np.linalg.norm(S[face_pt[f]] - S[quads[f]].mean(axis=0)), max(np.linalg.norm(S[edge_pt[f][k]] - (S[quads[f][k]] + S[quads[f][(k + 1) % 4]]) / 2) for k in range(4)))
big = {f for f in range(len(quads)) if not of_hand[f] and stands_off(f) > 0.001}
split = {edge_pt[f][k] for f in big for k in range(4)}
tris = [[], []]
for f in range(len(quads)):
    q, e, m = quads[f], edge_pt[f], face_pt[f]
    t = tris[0 if of_hand[f] else 1]
    if f in big:
        for k in range(4):
            t += cut([q[k], e[k], m, e[k - 1]], S)
    else:
        t += cut([v for k in range(4) for v in ([q[k], e[k]] if e[k] in split else [q[k]])], S)
first = sorted({i for t in tris[0] for i in t})
then = sorted({i for t in tris[1] for i in t} - set(first))
slot = {i: n for n, i in enumerate(first + then)}
index = [slot[i] for t in tris[0] + tris[1] for i in t]
X = X[first + then]

# --- written out --------------------------------------------------------------
Q = 20000  # steps a metre (0.05 mm)
pos = np.round(X[:, :3] * Q).astype('<i2').tobytes()
skin = b''
for w in X[: len(first), 3:]:
    c = sorted(enumerate(w), key=lambda x: -x[1])[:4]
    total = sum(x for _, x in c) or 1
    skin += struct.pack('<8B', *[x for n, v in c for x in ((n, round(255 * v / total)) if v > 0 else (0, 0))])
rel = lambda p: [round(float(c), 5) for c in p - wrist]
b64 = lambda x: base64.b64encode(x).decode()
with open(out, 'w') as f:
    f.write('// A right hand and forearm, cut from the MakeHuman base mesh (CC0 1.0: github.com/makehumancommunity/makehuman)\n')
    f.write('// by tools/extract_hand.py. Not written by hand: run the tool to change it.\n')
    f.write('// As it stands in MakeHuman (the wrist joint at 0): fitted to the game\'s hand in handMesh.js.\n')
    f.write('export const HAND_DATA = {\n')
    f.write('  steps: %d, // positions: this many steps a metre, int16 x, y, z\n' % Q)
    f.write('  vertices: %d,\n  triangles: %d,\n' % (len(first), len(tris[0])))
    f.write('  // Of the bare forearm besides, after the hand\'s in the lists (its triangles use the hand\'s last ring too).\n')
    f.write('  armVertices: %d,\n  armTriangles: %d,\n' % (len(then), len(tris[1])))
    f.write('  elbow: %s,\n' % json.dumps(rel(elbow)))
    f.write('  // [bone, head x, y, z, tail x, y, z] in metres\n  bones: %s,\n' % json.dumps([[n] + rel(heads[n]) + rel(tails[n]) for n in BONES]))
    f.write("  positions: '%s',\n" % b64(pos))
    f.write("  // a vertex of the hand's four [bone, weight / 255]\n  skin: '%s',\n" % b64(skin))
    f.write("  // uint16 corners of the triangles\n  index: '%s',\n" % b64(np.array(index, '<u2').tobytes()))
    f.write('};\n')
print('hand: %d vertices, %d triangles; forearm %d, %d more, %.0f mm -> %s (%d KB)' % (len(first), len(tris[0]), len(then), len(tris[1]), long * 1000, out, os.path.getsize(out) // 1024))
