"""Makes the hand model of the 3D guitar: shared/hands/hand-model.js, skin.jpg and skin-normal.jpg.

    python build_hands.py left.glb OUT_FOLDER        (needs numpy and Pillow)

left.glb is the generic hand of the npm package @webxr-input-profiles/assets (MIT licence, see shared/hands/LICENSE.txt).
This script smooths it, adds a forearm and nails, and paints the skin. The app never runs it.
Axes of the finished hand, in centimetres: x towards the thumb, y along the fingers, z out of the back of the hand; the wrist is the origin.
"""
import base64, json, struct, sys
from pathlib import Path
import numpy as np
from PIL import Image, ImageFilter

SIZE = 1024                                                         # pixels of the skin pictures
FINGERS = ['thumb', 'index', 'middle', 'ring', 'pinky']
rng = np.random.default_rng(5)
smooth = lambda x, a, b: (lambda t: t * t * (3 - 2 * t))(np.clip((x - a) / (b - a), 0, 1))
unit = lambda v: v / np.maximum(np.linalg.norm(v, axis=-1, keepdims=True), 1e-9)


# ---------- reading ----------
def read(path):
    b = Path(path).read_bytes(); n = struct.unpack('<I', b[12:16])[0]; j = json.loads(b[20:20 + n]); data = b[28 + n:]
    kinds = {5126: 'f4', 5123: 'u2', 5121: 'u1', 5125: 'u4'}; wide = {'SCALAR': 1, 'VEC2': 2, 'VEC3': 3, 'VEC4': 4, 'MAT4': 16}
    def acc(i):
        a = j['accessors'][i]; v = j['bufferViews'][a['bufferView']]; k = wide[a['type']]
        return np.frombuffer(data, kinds[a['componentType']], a['count'] * k, v.get('byteOffset', 0) + a.get('byteOffset', 0)).reshape(-1, k)
    m = j['meshes'][0]['primitives'][0]; at = {k: acc(v) for k, v in m['attributes'].items()}; skin = j['skins'][0]
    names = [j['nodes'][i]['name'] for i in skin['joints']]
    bind = np.linalg.inv(acc(skin['inverseBindMatrices']).reshape(-1, 4, 4).transpose(0, 2, 1).astype(float))
    w = np.zeros((len(at['POSITION']), len(names))); np.add.at(w, (np.arange(len(w))[:, None], at['JOINTS_0'].astype(int)), at['WEIGHTS_0'].astype(float))
    return at['POSITION'].astype(float), at['TEXCOORD_0'].astype(float), w, acc(m['indices']).reshape(-1, 3).astype(int), names, bind


# ---------- shape ----------
def halve(p, w, f, uv, fuv):
    """One step of Loop subdivision. f: corners by point, fuv: corners by texture point."""
    edge = {}; 
    for t in f:
        for a, b, c in ((t[0], t[1], t[2]), (t[1], t[2], t[0]), (t[2], t[0], t[1])): edge.setdefault((min(a, b), max(a, b)), []).append(c)
    ids = {e: len(p) + i for i, e in enumerate(edge)}; P = np.hstack([p, w]); mid = []; near = [[] for _ in p]; rim = [[] for _ in p]
    for (a, b), o in edge.items():
        mid.append(P[a] * .375 + P[b] * .375 + (P[o[0]] + P[o[1]]) * .125 if len(o) == 2 else (P[a] + P[b]) / 2)
        near[a].append(b); near[b].append(a)
        if len(o) == 1: rim[a].append(b); rim[b].append(a)
    old = P.copy()
    for i, r in enumerate(near):
        if rim[i]: old[i] = P[i] * .75 + P[rim[i]].sum(0) * .125; continue
        n = len(r); beta = 3 / 16 if n == 3 else 3 / (8 * n); old[i] = P[i] * (1 - n * beta) + P[r].sum(0) * beta
    out = np.vstack([old, mid]); uvid = {}; uvs = list(uv); F = []; FU = []
    def um(a, b):
        k = (min(a, b), max(a, b))
        if k not in uvid: uvid[k] = len(uvs); uvs.append((uv[a] + uv[b]) / 2)
        return uvid[k]
    for t, u in zip(f, fuv):
        e = [ids[(min(t[i], t[(i + 1) % 3]), max(t[i], t[(i + 1) % 3]))] for i in range(3)]; q = [um(u[i], u[(i + 1) % 3]) for i in range(3)]
        F += [(t[0], e[0], e[2]), (t[1], e[1], e[0]), (t[2], e[2], e[1]), tuple(e)]; FU += [(u[0], q[0], q[2]), (u[1], q[1], q[0]), (u[2], q[2], q[1]), tuple(q)]
    return out[:, :3], out[:, 3:], np.array(F), np.array(uvs), np.array(FU)


def normals(p, f):
    n = np.zeros_like(p); c = np.cross(p[f[:, 1]] - p[f[:, 0]], p[f[:, 2]] - p[f[:, 0]])
    for k in range(3): np.add.at(n, f[:, k], c)
    return unit(n)


def build(glb):
    pos, uv, w, tri, names, bind = read(glb)
    turn = np.array([[0, 0, -1.], [0, -1, 0], [-1, 0, 0]]); wrist = bind[names.index('wrist')][:3, 3]
    place = lambda q: (q - wrist) @ turn.T * 100
    cap = np.array([(uv[t, 0].mean() < .3) and (uv[t, 1].mean() < .3) for t in tri]); tri = tri[~cap]              # the lid over the wrist
    key, back = np.unique(np.round(pos, 6), axis=0, return_inverse=True); back = back.ravel()
    p = place(key); W = np.zeros((len(key), len(names))); W[back] = w; f = back[tri]; fu = tri.copy()
    used = np.unique(f); re = -np.ones(len(p), int); re[used] = np.arange(len(used)); p, W, f = p[used], W[used], re[f]

    joints = {}                                                    # origin and frame (towards the thumb, along, out of the back) of every joint
    for n, m in zip(names, bind):
        r = turn @ m[:3, :3]; joints[n] = (place(m[:3, 3]), unit(np.stack([r[:, 0], -r[:, 2], r[:, 1]], 1).T).T)

    # forearm: rings from the open edge of the wrist to the elbow
    cnt = {}
    for t in f:
        for a, b in ((t[0], t[1]), (t[1], t[2]), (t[2], t[0])): cnt[(a, b)] = 1
    nxt = {b: a for a, b in cnt if (b, a) not in cnt}; start = next(iter(nxt)); loop = [start]
    while nxt[loop[-1]] != start: loop.append(nxt[loop[-1]])
    n = len(loop); L = p[loop]; mid = L.mean(0); ang = np.arctan2(L[:, 2] - mid[2], L[:, 0] - mid[0]); prev = list(loop); base = len(p)
    ang = np.unwrap(ang); turnsign = np.sign(ang[-1] - ang[0]); uvs = list(uv); lens = [1.2, 2.6, 4.2, 6, 8, 10.2, 12.6, 15.2, 18, 21, 24]
    U = lambda j, d: (.665 + .32 * j / n, .725 + .26 * (d / 24))
    first = len(uvs); uvs += [U(j, 0) for j in range(n + 1)]; newp, newf, newu = [], [], []
    for i, d in enumerate(lens):
        g = smooth(np.array(d), 1, 15); rx, rz = 2.72 + 1.75 * g, 1.95 + 1.95 * g; k = smooth(np.array(d), 0, 6)
        ell = np.stack([mid[0] + rx * np.cos(ang) * (1 + .03 * np.cos(2 * ang)) + .25 * g, np.full(n, mid[1] - d), mid[2] + rz * np.sin(ang)], 1)
        ring = np.stack([L[:, 0], L[:, 1] - d, L[:, 2]], 1) * (1 - k) + ell * k; ring[:, 1] = L[:, 1] * (1 - k) + mid[1] * k - d
        ids = list(range(base + i * n, base + (i + 1) * n)); newp.append(ring); u0, u1 = first + i * (n + 1), first + (i + 1) * (n + 1); uvs += [U(j, d) for j in range(n + 1)]
        for j in range(n):
            a, b, c, e = prev[j], prev[(j + 1) % n], ids[j], ids[(j + 1) % n]
            newf += [(a, c, b), (b, c, e)]; newu += [(u0 + j, u1 + j, u0 + j + 1), (u0 + j + 1, u1 + j, u1 + j + 1)]
        prev = ids
    p = np.vstack([p, *newp]); wz = np.zeros((n * len(lens), len(names))); wz[:, names.index('wrist')] = 1; W = np.vstack([W, wz])
    f = np.vstack([f, newf]); fu = np.vstack([fu, newu]); uv = np.array(uvs)
    # the extra faces must turn the same way as the hand's
    v = np.einsum('ij,ij->i', np.cross(p[f[:, 1]] - p[f[:, 0]], p[f[:, 2]] - p[f[:, 0]]), p[f].mean(1) - np.array([0, 0, 0]) - np.stack([np.full(len(f), mid[0]), p[f].mean(1)[:, 1], np.full(len(f), mid[2])], 1))
    k = np.arange(len(f)) >= len(f) - len(newf); hand = np.sign(np.einsum('ij,ij->i', *(lambda t: (np.cross(p[t[:, 1]] - p[t[:, 0]], p[t[:, 2]] - p[t[:, 0]]), p[t].mean(1) - np.array([mid[0], 0, mid[2]])))(f[(~k)])).sum())
    if np.sign(v[k].sum()) != hand: f[k] = f[k][:, ::-1]; fu[k] = fu[k][:, ::-1]
    if hand < 0: f = f[:, ::-1]; fu = fu[:, ::-1]
    p, W, f, uv, fu = halve(p, W, f, uv, fu)

    # weights: hand bones as they are, the wrist blends into a forearm bone
    bones = ['wrist'] + [f'{a}-{b}' for a in FINGERS for b in (('metacarpal', 'phalanx-proximal', 'phalanx-distal') if a == 'thumb' else ('finger-phalanx-proximal', 'finger-phalanx-intermediate', 'finger-phalanx-distal'))]
    B = np.zeros((len(p), 17)); 
    for i, nme in enumerate(names):
        tgt = nme.replace('-tip', '-phalanx-distal') if 'tip' in nme else nme
        if nme != 'thumb-metacarpal' and 'metacarpal' in nme: tgt = 'wrist'
        B[:, bones.index(tgt)] += W[:, i]
    arm = 1 - smooth(p[:, 1], -4.2, .8); B[:, 16] = B[:, 0] * arm; B[:, 0] *= 1 - arm
    return p, B, f, uv, fu, joints, bones


# ---------- where a point lies on its finger ----------
def chain(joints, name):
    pre = 'thumb-' if name == 'thumb' else name + '-finger-'
    parts = ['metacarpal', 'phalanx-proximal', 'phalanx-distal', 'tip'] if name == 'thumb' else ['phalanx-proximal', 'phalanx-intermediate', 'phalanx-distal', 'tip']
    return [joints[pre + x] for x in parts]


def local(p, own, joints):
    """For every point: finger (0-4, -1 palm), length along the finger counted in joints (0 knuckle .. 3 tip), sideways and outward distance."""
    out = np.zeros((len(p), 3)); 
    for i, name in enumerate(FINGERS):
        c = chain(joints, name); m = own == i; q = p[m]
        if not len(q): continue
        best = np.full(len(q), 1e9); res = np.zeros((len(q), 3))
        for s in range(3):
            a, fr = c[s]; b = c[s + 1][0]; d = b - a; l = np.linalg.norm(d); d = d / l; side = unit(fr[:, 0] - d * (fr[:, 0] @ d)); up = np.cross(side, d); r = q - a
            t = r @ d / l; e = np.maximum(0, np.maximum(-t if s else -t * .2, (t - 1) if s < 2 else (t - 1) * .2)) * l; hit = e < best
            best[hit] = e[hit]; res[hit] = np.stack([s + (np.clip(t, 0, 1) if s < 2 and s else t), r @ side, r @ up], 1)[hit]
        out[m] = res
    return out


# ---------- skin ----------
def noise(q, scale, seed):
    """Smooth random values in space."""
    r = np.random.default_rng(seed); g = r.random((32, 32, 32)); x = q / scale + 100; i = np.floor(x).astype(int); t = x - i; t = t * t * (3 - 2 * t); v = 0
    for a in (0, 1):
        for b in (0, 1):
            for c in (0, 1):
                v = v + g[(i[..., 0] + a) % 32, (i[..., 1] + b) % 32, (i[..., 2] + c) % 32] * (t[..., 0] if a else 1 - t[..., 0]) * (t[..., 1] if b else 1 - t[..., 1]) * (t[..., 2] if c else 1 - t[..., 2])
    return v * 2 - 1


def cells(q, scale, seed):
    """Distance to the borders of small random cells: the fine net of lines on skin."""
    r = np.random.default_rng(seed); jit = r.random((24, 24, 24, 3)); x = q / scale + 60; i = np.floor(x).astype(int); a = np.full(len(q), 9.); b = a.copy()
    for dx in (-1, 0, 1):
        for dy in (-1, 0, 1):
            for dz in (-1, 0, 1):
                c = i + (dx, dy, dz); d = np.linalg.norm(c + jit[c[:, 0] % 24, c[:, 1] % 24, c[:, 2] % 24] - x, axis=1); s = d < a; b = np.where(s, a, np.minimum(b, d)); a = np.where(s, d, a)
    return b - a


def curve(q, pts):
    """Distance from points to a smooth line through pts, and how far along it."""
    pts = np.array(pts, float); k = np.linspace(0, len(pts) - 1, 60); i = np.minimum(k.astype(int), len(pts) - 2); t = (k - i)[:, None]
    P = np.vstack([2 * pts[0] - pts[1], pts, 2 * pts[-1] - pts[-2]]); a, b, c, d = P[i], P[i + 1], P[i + 2], P[i + 3]
    s = .5 * (2 * b + (c - a) * t + (2 * a - 5 * b + 4 * c - d) * t * t + (3 * b - a - 3 * c + d) * t ** 3)
    best = np.full(len(q), 1e9); at = np.zeros(len(q)); q = q.astype(float)
    for n in range(len(s) - 1):
        d = s[n + 1] - s[n]; u = np.clip((q - s[n]) @ d / max(d @ d, 1e-12), 0, 1); e = ((q - s[n] - u[:, None] * d) ** 2).sum(1); m = e < best; best[m] = e[m]; at[m] = (n + u[m]) / (len(s) - 1)
    return np.sqrt(best), at


def skin(p, nrm, own, loc, joints):
    """Height in millimetres and colour of skin points. nrm: normals; own, loc: from local()."""
    h = np.zeros(len(p)); red = np.zeros(len(p)); dark = np.zeros(len(p)); blue = np.zeros(len(p))
    back = nrm[:, 2]; t, x, z = loc.T; dors = np.zeros(len(p)); dors[own < 0] = back[own < 0]
    for i, name in enumerate(FINGERS):
        m = own == i; dors[m] = (z / np.sqrt(x * x + z * z + 1e-6))[m]
    up, down = smooth(dors, -.05, .55), smooth(-dors, -.1, .5)
    wob = noise(p, .5, 1) * .035 + noise(p, .17, 2) * .018
    groove = lambda d, wdt: np.exp(-(d / wdt) ** 2)
    for i, name in enumerate(FINGERS):
        m = own == i; ln = [np.linalg.norm(chain(joints, name)[k + 1][0] - chain(joints, name)[k][0]) for k in range(3)]
        cm = np.where(t < 1, (t - 1) * ln[0], np.where(t < 2, (t - 1) * ln[1], ln[1] + (t - 2) * ln[2]))      # along the finger from its middle joint
        rr = np.sqrt(x * x + z * z); bow = (x ** 2) * .22
        mids = [(ln[1], .9)] if name == 'thumb' else [(0, 1.), (ln[1], .62)]
        for c, k in mids:                                          # wrinkles over the joints, on the back
            zone = np.exp(-((cm - c) / (.52 * k + .1)) ** 2) * up * m
            for o, a in zip((-.52, -.33, -.17, 0, .15, .31, .5), (.5, .8, 1, 1.1, 1, .75, .45)):
                dd = cm - c - o * k + np.sign(o) * bow * (abs(o) + .1) + wob * 1.3; g = groove(dd, .032) * zone * a * k; h -= .30 * g; dark += .34 * g
            h += .22 * zone * k; red += .55 * zone * k
        for c, k in ([(ln[0] * -.0 - 0, 1), (ln[1], .8)] if name != 'thumb' else [(ln[1], .8)]):                       # creases inside the finger
            for o in ((-.09, .09) if c == 0 and name != 'thumb' else (0,)):
                g = groove(cm - c - o + wob * .9, .038) * down * m; h -= .3 * g * k; dark += .36 * g * k; red += .25 * g
        if name != 'thumb':
            for o in (.30, .45): g = groove((t - o) * ln[0] + wob, .04) * down * m * smooth(t, .1, .3); h -= .2 * g * (o > .4 or .6); dark += .24 * g; red += .15 * g
        red += (smooth(t, 2.25, 2.85) * (.3 * down + .12)) * m; red += .16 * smooth(t, .6, 1.4) * m
    # palm lines, given on the flat hand and pushed onto the skin
    palm = smooth(-back, .1, .6) * (own < 0); flat = p * (1, 1, 0)
    J = {n: joints[('thumb-metacarpal' if n == 'thumb' else n + '-finger-phalanx-proximal')][0] for n in FINGERS}
    K = lambda n, dx, dy: (J[n][0] + dx, J[n][1] + dy, 0)
    lines = [([K('pinky', -1.2, -.6), K('ring', -.5, -.55), K('middle', -.3, -.1), K('middle', .9, .9)], 1.), ([K('index', 1.3, -1.6), K('middle', .6, -2.2), K('ring', 0, -3.0), K('pinky', -.4, -4.)], .9),
             ([K('index', 1.3, -1.5), K('middle', 1.2, -2.9), K('middle', .5, -5.), K('middle', .7, -7.4)], 1.1), ([K('middle', -.4, -1.4), K('middle', -.5, -4), K('middle', -.1, -6.8)], .4)]
    for pts, a in lines:
        d, s = curve(flat, pts); g = groove(d + abs(wob) * .8, .05) * palm * a * smooth(s, 0, .1) * smooth(1 - s, 0, .15); h -= .32 * g; dark += .38 * g; red += .35 * g
    for yy, a in ((-.55, 1), (-1.05, .8), (.1, .4)):
        g = groove(p[:, 1] - yy + .05 * p[:, 0] ** 2 + wob * 1.5, .045) * smooth(-back, -.1, .5) * (own < 0) * a; h -= .35 * g; dark += .4 * g
    # tendons, knuckles and veins on the back of the hand
    bk = smooth(back, .25, .8) * (own < 0) + up * (own >= 0) * smooth(-t, -.35, .1)
    for n in FINGERS[1:]:
        d, s = curve(flat, [K(n, 0, .1), (J[n][0] * .62, J[n][1] * .5, 0), (J[n][0] * .22, .4, 0)]); h += .75 * np.exp(-(d / .22) ** 2) * bk * smooth(1 - s, .05, .6) * smooth(s, 0, .12)
        d = np.linalg.norm((p - J[n]) * (1, .8, 0), axis=1); red += .55 * np.exp(-(d / .75) ** 2) * bk
        for o in (-.35, -.1, .15, .38): g = groove(p[:, 1] - J[n][1] - o + wob * 2, .05) * np.exp(-((p[:, 0] - J[n][0]) / .65) ** 2) * bk; h -= .12 * g; dark += .12 * g
    between = lambda a, b, dy: tuple((J[a] + J[b])[:2] / 2 + (0, dy)) + (0,)
    veins = [[between('index', 'middle', -.6), between('index', 'middle', -2.4), (1.2, 4.2, 0), (1.9, 2, 0), (2.2, -.5, 0), (1.9, -5, 0), (1.2, -11, 0)], [between('ring', 'pinky', -.5), between('ring', 'middle', -2.5), (-.3, 4.4, 0), (1.2, 4.2, 0)],
             [between('ring', 'pinky', -.8), between('ring', 'pinky', -3), (-1.6, 3, 0), (-1.5, 0, 0), (-1.2, -5, 0), (-.4, -12, 0)], [between('ring', 'middle', -.8), between('ring', 'middle', -2.5)]]
    top = smooth(back, .1, .7) * (own < 0)
    for v in veins: d, s = curve(flat + noise(p, 1.3, 8)[:, None] * (.12, .05, 0), v); e = smooth(s, 0, .12) * smooth(1 - s, 0, .2) * top; h += .3 * np.exp(-(d / .16) ** 2) * e; blue += .4 * np.exp(-(d / .2) ** 2) * e
    # fine skin
    net = cells(p * (1, .8, 1), .13, 3); fine = cells(p, .062, 4); inner = np.where(own < 0, smooth(-back, 0, .5), down)
    h += (np.minimum(net, .3) / .3 - 1) * .055 * (1 - .75 * inner) + (np.minimum(fine, .3) / .3 - 1) * .03; h += noise(p, .3, 5) * .05
    mott = noise(p, 1.6, 6) * .5 + noise(p, .55, 7) * .35 + noise(p, .2, 9) * .2
    c = np.array([201, 148, 116.]) * (1 - inner[:, None]) + np.array([222, 165, 139.]) * inner[:, None]
    red = np.clip(red + mott * .28 + .05, -.3, 1.3)[:, None]; c = c * (1 + red * np.array([.015, -.17, -.17])); c = c * (1 - np.clip(dark, 0, 1)[:, None] * np.array([.28, .42, .45]))
    c = c * (1 + blue[:, None] * np.array([-.12, -.035, .0])) * (1 + mott[:, None] * .035) * (1 + (np.minimum(net, .3) / .3 - 1)[:, None] * .05 * (1 - inner[:, None]))
    fre = smooth(cells(p, .9, 11), .0, .035) < .5; c = c * (1 - .0 * fre[:, None])
    return h, c


def paint(p, nrm, B, f, uv, fu, joints):
    H = np.zeros((SIZE, SIZE)); C = np.zeros((SIZE, SIZE, 3)); on = np.zeros((SIZE, SIZE), bool); Q = np.zeros((SIZE, SIZE, 3)); N = Q.copy(); O = np.full((SIZE, SIZE), -1)
    who = owner(B)
    for t, u in zip(f, fu):
        q = uv[u] * SIZE - .5; lo = np.maximum(np.floor(q.min(0)).astype(int) - 1, 0); hi = np.minimum(np.ceil(q.max(0)).astype(int) + 2, SIZE); xs, ys = np.meshgrid(np.arange(lo[0], hi[0]), np.arange(lo[1], hi[1]))
        a, b, c = q; det = (b[0] - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (b[1] - a[1])
        if abs(det) < 1e-9: continue
        v = ((xs - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (ys - a[1])) / det; w = ((b[0] - a[0]) * (ys - a[1]) - (xs - a[0]) * (b[1] - a[1])) / det; k = np.stack([1 - v - w, v, w], -1); m = (k > -.02).all(-1)
        yy, xx = ys[m], xs[m]; k = k[m]; Q[yy, xx] = k @ p[t]; N[yy, xx] = k @ nrm[t]; on[yy, xx] = True; O[yy, xx] = who[t[0]]
    q = Q[on]; o = O[on]; hh, cc = skin(q, unit(N[on]), o, local(q, o, joints), joints); H[on] = hh; C[on] = cc
    for _ in range(10):                                            # carry the edges outwards so no seam shows
        g = np.zeros((SIZE, SIZE)); hs = g.copy(); cs = np.zeros_like(C)
        for dy, dx in ((0, 1), (1, 0), (0, -1), (-1, 0)): s = np.roll(on, (dy, dx), (0, 1)); g += s; hs += np.roll(H, (dy, dx), (0, 1)) * s; cs += np.roll(C, (dy, dx), (0, 1)) * s[..., None]
        new = ~on & (g > 0); H[new] = hs[new] / g[new]; C[new] = cs[new] / g[new][:, None]; on |= new
    C[~on] = (205, 150, 122); return H, C


def owner(B): s = np.stack([B[:, 1 + 3 * i:4 + 3 * i].sum(1) for i in range(5)], 1); return np.where(s.max(1) > .5, s.argmax(1), -1)


# ---------- nails ----------
def nails(p, f, B, joints):
    """A thin curved plate on every finger, laid on the skin: 7 rows from the root to the free edge, 9 points each."""
    out = []; who = owner(B)
    for i, name in enumerate(FINGERS):
        c = chain(joints, name); a, fr = c[2]; d = unit(c[3][0] - a); side = unit(fr[:, 0] - d * (fr[:, 0] @ d)); up = np.cross(side, d); L = np.stack([(p - a) @ side, (p - a) @ d, (p - a) @ up], 1)
        T = L[f[(who[f] == i).all(1)]]; end = T[..., 1].max(); half = {'thumb': .6, 'index': .46, 'middle': .48, 'ring': .45, 'pinky': .38}[name]; long = half * 2.3
        def top(x, y):                                             # height of the skin above the finger's axis
            v0, v1, v2 = T[:, 0], T[:, 1] - T[:, 0], T[:, 2] - T[:, 0]; det = v1[:, 0] * v2[:, 1] - v2[:, 0] * v1[:, 1]; det = np.where(abs(det) < 1e-12, 1e-12, det)
            u = ((x - v0[:, 0]) * v2[:, 1] - v2[:, 0] * (y - v0[:, 1])) / det; v = (v1[:, 0] * (y - v0[:, 1]) - (x - v0[:, 0]) * v1[:, 1]) / det; m = (u >= -1e-6) & (v >= -1e-6) & (u + v <= 1 + 1e-6)
            return (v0[:, 2] + u * v1[:, 2] + v * v2[:, 2])[m].max() if m.any() else np.nan
        near = np.abs(T[..., 1] - end + .8) < .3; cx = (T[..., 0][near].max() + T[..., 0][near].min()) / 2; bed = end - .3; R = np.zeros((7, 9, 3))
        for r in range(7):
            for s in range(9):
                v, u = r / 6, s / 4 - 1; X = cx + u * half * (1 - .1 * (1 - v) ** 2 - .04 * v); Y = end - long - .04 + v * long + .2 * half * u * u * (1 - v) - .5 * half * u * u * v; y0 = min(Y, bed - .12 * u * u)
                z = top(X, y0); slope = (z - top(X, y0 - .15)) / .15; R[r, s] = X, Y, z + max(slope, -.35) * (Y - y0) + .03 - .035 * (r == 0)
        z = R[..., 2]; pad = np.pad(z, 1, 'edge'); R[..., 2] = np.maximum(z, (pad[:-2, 1:-1] + pad[2:, 1:-1] + pad[1:-1, :-2] + pad[1:-1, 2:]) / 4)
        out.append(dict(p=a + R[..., 0:1] * side + R[..., 1:2] * d + R[..., 2:3] * up, d=d))
    return out


def main():
    p, B, f, uv, fu, joints, bones = build(sys.argv[1]); out = Path(sys.argv[2]); out.mkdir(parents=True, exist_ok=True); n = normals(p, f); own = owner(B); loc = local(p, own, joints)
    # a little anatomy the plain model lacks: thicker joints, fuller fingertips, knuckles
    t = loc[:, 0]; g = np.zeros(len(p)); fin = own > 0; g += .045 * np.exp(-((t - 1) / .16) ** 2) * fin + .03 * np.exp(-((t - 2) / .16) ** 2) * fin - .035 * np.exp(-((t - 1.5) / .22) ** 2) * fin + .05 * np.exp(-((t - 2.55) / .3) ** 2) * (loc[:, 2] < 0) * (own >= 0)
    for nme in FINGERS[1:]: j = joints[nme + '-finger-phalanx-proximal'][0]; g += .11 * np.exp(-(np.linalg.norm((p - j)[:, :2], axis=1) / .6) ** 2) * smooth(n[:, 2], .2, .8)
    p = p + n * g[:, None]; n = normals(p, f)
    H, C = paint(p, n, B, f, uv, fu, joints)
    mm = 180 / (.6 * SIZE); gx = (np.roll(H, -1, 1) - np.roll(H, 1, 1)) / (2 * mm); gy = (np.roll(H, -1, 0) - np.roll(H, 1, 0)) / (2 * mm)
    nm = unit(np.stack([-gx, gy, np.ones_like(gx)], -1)); Image.fromarray(np.clip(nm * 127.5 + 127.5, 0, 255).astype('u1')).save(out / 'skin-normal.jpg', quality=90, subsampling=0); Image.fromarray(np.clip(C, 0, 255).astype('u1')).save(out / 'skin.jpg', quality=90)

    pair, inv = np.unique(np.stack([f.ravel(), fu.ravel()], 1), axis=0, return_inverse=True); ix = inv.reshape(-1, 3); P = p[pair[:, 0]]; Nn = n[pair[:, 0]]; UV = uv[pair[:, 1]]; BW = B[pair[:, 0]]
    order = np.argsort(-BW, 1)[:, :4]; wt = np.take_along_axis(BW, order, 1); wt /= wt.sum(1, keepdims=True)
    plates = nails(p, f, B, joints); J = {}
    for i, name in enumerate(FINGERS): J[name] = [dict(at=c.round(4).tolist(), side=r[:, 0].round(5).tolist(), along=r[:, 1].round(5).tolist(), up=r[:, 2].round(5).tolist()) for c, r in chain(joints, name)]
    b64 = lambda a: base64.b64encode(a.tobytes()).decode()
    data = dict(bones=[b.replace('-finger-phalanx', '').replace('-phalanx', '') for b in bones] + ['forearm'], count=len(P), joints=J, pos=b64(P.astype('<f4')), nor=b64(np.round(Nn * 32767).astype('<i2')), uv=b64(np.round(np.clip(UV, 0, 1) * 65535).astype('<u2')),
                bone=b64(order.astype('u1')), weight=b64(np.round(wt * 255).astype('u1')), index=b64(ix.astype('<u2')), nails={FINGERS[i]: np.round(q['p'], 4).reshape(-1).tolist() for i, q in enumerate(plates)})
    (out / 'hand-model.js').write_text('// Made by tools/build_hands.py from the MIT-licensed WebXR generic hand (see LICENSE.txt). Do not edit by hand.\nexport default ' + json.dumps(data) + ';\n', encoding='utf-8')
    print(len(P), 'points,', len(ix), 'triangles;', {x.name: x.stat().st_size for x in out.iterdir()})


if __name__ == '__main__': main()
