"""Builds assets/him/world.bin for the website's Himalaya Ride scene from the game's own stage data
(Gata Loops, Manali-Leh stage 8): real Copernicus heights and the real OSM road.
Run: python3 src/him3d/prep_world.py   (needs numpy; reads ~/projects/himalaya-ride/data)"""
import json, struct, pathlib, numpy as np
SRC = pathlib.Path.home() / 'projects/himalaya-ride/data/manali_leh/manali_leh_08'
OUT = pathlib.Path(__file__).resolve().parents[2] / 'assets/him/world.bin'
st = json.load(open(SRC / 'stage.json'))
W, L, lo, hi = st['width_m'], st['length_m'], st['min_height_m'], st['max_height_m']
h = np.fromfile(SRC / 'heightmap.raw', dtype='<u2').reshape(4097, 4097).astype(np.float32) / 65535 * (hi - lo) + lo

def sample(x, z):                      # bilinear, x east, z north, metres
    fx, fz = np.clip(x / W * 4096, 0, 4095.999), np.clip(z / L * 4096, 0, 4095.999)
    ix, iz = fx.astype(int), fz.astype(int); tx, tz = fx - ix, fz - iz
    return (h[iz, ix] * (1 - tx) + h[iz, ix + 1] * tx) * (1 - tz) + (h[iz + 1, ix] * (1 - tx) + h[iz + 1, ix + 1] * tx) * tz

# ---- road: resample every 3 m, smooth the line a little and the grade a lot
r = np.array(st['route']).reshape(-1, 2)
d = np.r_[0, np.cumsum(np.hypot(*np.diff(r, axis=0).T))]
K0, K1 = 600.0, 12900.0                # the loops
s = np.arange(K0, K1, 3.0)
x, z = np.interp(s, d, r[:, 0]), np.interp(s, d, r[:, 1])
def smooth(a, n):
    k = np.ones(n) / n; p = np.pad(a, n // 2, mode='edge'); return np.convolve(p, k, mode='valid')[:len(a)]
x, z = smooth(x, 5), smooth(z, 5)
y = smooth(smooth(sample(x, z), 81), 81)

# ---- near tile (carved for the road) and the far stage
X0, Z0, SIZE, N = 2850.0, 3250.0, 2700.0, 337
gx = X0 + np.arange(N) * SIZE / (N - 1); gz = Z0 + np.arange(N) * SIZE / (N - 1)
GX, GZ = np.meshgrid(gx, gz)
near = sample(GX, GZ).astype(np.float32)
cell = SIZE / (N - 1)
best = np.full((N, N), 1e9, np.float32); road = np.zeros((N, N), np.float32)
R = 15.0; k = int(R / cell) + 1
for px, pz, py in zip(x, z, y):
    ci, cj = int(round((px - X0) / cell)), int(round((pz - Z0) / cell))
    i0, i1, j0, j1 = max(ci - k, 0), min(ci + k + 1, N), max(cj - k, 0), min(cj + k + 1, N)
    if i0 >= i1 or j0 >= j1: continue
    dd = np.hypot(GX[j0:j1, i0:i1] - px, GZ[j0:j1, i0:i1] - pz)
    m = dd < best[j0:j1, i0:i1]
    best[j0:j1, i0:i1][m] = dd[m]; road[j0:j1, i0:i1][m] = py
t = np.clip((best - 6.0) / (R - 6.0), 0, 1); t = t * t * (3 - 2 * t)      # 0 on the road bench, 1 away from it
near = np.where(best < 1e8, (road - 0.45) * (1 - t) + near * t, near)

M = 193
fx_, fz_ = np.linspace(0, W, M), np.linspace(0, L, M)
FX, FZ = np.meshgrid(fx_, fz_)
far = sample(FX, FZ).astype(np.float32)
inside = (FX > X0 + 90) & (FX < X0 + SIZE - 90) & (FZ > Z0 + 90) & (FZ < Z0 + SIZE - 90)
far[inside] -= 60                      # the near tile covers this part
near = np.maximum(near, lo + 3)          # stay above the lowered far mesh on the valley floor

def q(a): return np.clip(np.round((a - lo) / (hi - lo) * 65535), 0, 65535).astype('<u2').tobytes()   # clip: a wrapped value is a 1.5 km spike
meta = dict(lo=lo, hi=hi, W=W, L=L, near=dict(x0=X0, z0=Z0, size=SIZE, n=N), far=dict(n=M),
            step=3.0, km0=round(st['km_from_start'] + K0 / 1000, 2),
            route=[round(float(v), 1) for v in np.c_[x, y, z].ravel()],
            credits=st.get('credits', []))
j = json.dumps(meta, separators=(',', ':')).encode(); j += b' ' * (-len(j) % 4)
OUT.write_bytes(struct.pack('<I', len(j)) + j + q(near) + q(far))
print('wrote', OUT, OUT.stat().st_size, 'bytes; road pts', len(x), 'alt', round(float(y[0])), '->', round(float(y[-1])), 'grade max %.1f%%' % (np.abs(np.diff(y)).max() / 3 * 100))
