"""Reading MakeHuman's data (for tools/extract_hand.py and extract_head.py).

The base mesh, targets, skeleton, weights, skins and proxies are MakeHuman
assets, released under CC0 1.0 (github.com/makehumancommunity/makehuman,
LICENSE.md part C). Nothing of MakeHuman's program is used.
"""
import json
import os

import numpy as np


class Base:
    """The base mesh in metres: V vertices, F faces of the body as lists of
    (vertex, uv) pairs, VT uv coordinates, G vertices of each helper group."""

    def __init__(self, data):
        self.data = data
        self.V, self.VT, self.F, self.G = [], [], [], {}
        group = ''
        for line in open(os.path.join(data, '3dobjs/base.obj')):
            if line.startswith('v '):
                self.V.append([float(x) * 0.1 for x in line.split()[1:4]])
            elif line.startswith('vt '):
                self.VT.append([float(x) for x in line.split()[1:3]])
            elif line.startswith('g '):
                group = line.split()[1]
            elif line.startswith('f '):
                corners = [tuple(int(x) - 1 if x else -1 for x in (p.split('/') + [''])[:2]) for p in line.split()[1:]]
                if group == 'body':
                    self.F.append(corners)
                else:
                    self.G.setdefault(group, set()).update(c[0] for c in corners)
        self.skel = json.load(open(os.path.join(data, 'rigs/default.mhskel')))
        self.weights = {}  # vertex -> {bone: weight}
        for bone, pairs in json.load(open(os.path.join(data, 'rigs/default_weights.mhw')))['weights'].items():
            for i, w in pairs:
                d = self.weights.setdefault(i, {})
                d[bone] = d.get(bone, 0) + w

    def target(self, path):
        """A target's offsets in metres: {vertex: [dx, dy, dz]}."""
        out = {}
        for line in open(os.path.join(self.data, path)):
            p = line.split()
            if len(p) == 4 and p[0].isdigit():
                out[int(p[0])] = [float(x) * 0.1 for x in p[1:]]
        return out

    def apply(self, offsets, w=1.0):
        for i, d in offsets.items():
            for k in range(3):
                self.V[i][k] += w * d[k]

    def joint(self, name):
        idx = self.skel['joints'][name]
        return [sum(self.V[i][k] for i in idx) / len(idx) for k in range(3)]

    def bone(self, name):
        b = self.skel['bones'][name]
        return self.joint(b['head']), self.joint(b['tail'])

    def subtree(self, name):
        """A bone and every bone under it."""
        kids = {}
        for n, b in self.skel['bones'].items():
            kids.setdefault(b['parent'], []).append(n)
        out, todo = [], [name]
        while todo:
            n = todo.pop()
            out.append(n)
            todo += kids.get(n, [])
        return out


def divide(X, Qd):
    """Catmull-Clark: each face in four. Old points first, then one an edge, then one a face."""
    n, m = len(X), len(Qd)
    fp = X[Qd].mean(axis=1)
    e = np.stack([Qd, np.roll(Qd, -1, axis=1)], axis=2).reshape(-1, 2)
    fe = np.repeat(np.arange(m), 4)
    key, inv, cnt = np.unique(np.sort(e, axis=1), axis=0, return_inverse=True, return_counts=True)
    inv = inv.reshape(-1)
    mid = X[key].mean(axis=1)
    fsum = np.zeros((len(key), X.shape[1]))
    np.add.at(fsum, inv, fp[fe])
    inner = cnt == 2
    ep = mid.copy()
    ep[inner] = (2 * mid[inner] + fsum[inner]) / 4
    val = np.zeros(n)
    F = np.zeros_like(X)
    np.add.at(F, Qd.reshape(-1), np.repeat(fp, 4, axis=0))
    np.add.at(val, Qd.reshape(-1), 1)
    ev = np.zeros(n)
    R = np.zeros_like(X)
    for k in (0, 1):
        np.add.at(R, key[:, k], mid)
        np.add.at(ev, key[:, k], 1)
    v, ev = val[:, None], ev[:, None]
    vp = (F / v + 2 * R / ev + (v - 3) * X) / v
    rim = np.zeros(n, bool)
    rim[key[cnt == 1].reshape(-1)] = True
    B = np.zeros_like(X)
    bn = np.zeros(n)
    for k in (0, 1):
        np.add.at(B, key[cnt == 1][:, k], mid[cnt == 1])
        np.add.at(bn, key[cnt == 1][:, k], 1)
    vp[rim] = B[rim] / bn[rim][:, None] / 2 + X[rim] / 2
    ei = inv.reshape(m, 4) + n
    fi = np.arange(m) + n + len(key)
    out = np.stack([np.stack([Qd[:, k], ei[:, k], fi, ei[:, k - 1]], axis=1) for k in range(4)], axis=1).reshape(-1, 4)
    return np.concatenate([vp, ep, fp]), out, ei, fi


def cut(poly, S):
    """A polygon (numbers of points of S) into triangles, by the shortest cuts."""
    n = len(poly)
    D = lambda i, j: ((S[poly[i]] - S[poly[j]]) ** 2).sum() if (j - i) % n not in (1, n - 1) else 0.0
    best = {}
    for span in range(1, n):
        for i in range(n - span):
            j = i + span
            best[i, j] = (0.0, -1) if span == 1 else min((best[i, k][0] + best[k, j][0] + D(i, k) + D(k, j), k) for k in range(i + 1, j))
    tris, todo = [], [(0, n - 1)]
    while todo:
        i, j = todo.pop()
        k = best[i, j][1]
        if k < 0:
            continue
        tris.append([poly[i], poly[k], poly[j]])
        todo += [(i, k), (k, j)]
    return tris
