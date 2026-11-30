// Himalaya Ride: scroll-driven 3D preview for the Soothram site.
// Real data from the game: Gata Loops terrain + road (world.bin) and the Tso 450 with its rider (bike.glb).
// Build: cd src/him3d && npm run build   ->  assets/him/him3d.js
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';

const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const sstep = (a, b, v) => { const t = clamp((v - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const lerp = (a, b, t) => a + (b - a) * t;
const hash = (i, j) => { const s = Math.sin(i * 127.1 + j * 311.7) * 43758.5453; return s - Math.floor(s); };
const Y0 = 4000;                      // metres taken off every height, for float precision

export async function start({ section, canvas, base, onFrame, onReady }) {
  const qs = new URLSearchParams(location.search);
  const forceP = qs.has('ridep') ? +qs.get('ridep') : null;

  /* ---------- data ---------- */
  const buf = await (await fetch(base + 'world.bin')).arrayBuffer();
  const jl = new DataView(buf).getUint32(0, true);
  const meta = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 4, jl)));
  const N = meta.near.n, M = meta.far.n, span = meta.hi - meta.lo;
  const nearH = new Uint16Array(buf, 4 + jl, N * N), farH = new Uint16Array(buf, 4 + jl + N * N * 2, M * M);
  const cx = meta.near.x0 + meta.near.size / 2, cz = meta.near.z0 + meta.near.size / 2;
  const grid = (arr, n, u, v) => {          // bilinear, u east 0..n-1, v north 0..n-1, metres above sea
    u = clamp(u, 0, n - 1.001); v = clamp(v, 0, n - 1.001);
    const i = u | 0, j = v | 0, tu = u - i, tv = v - j, k = j * n + i;
    return ((arr[k] * (1 - tu) + arr[k + 1] * tu) * (1 - tv) + (arr[k + n] * (1 - tu) + arr[k + n + 1] * tu) * tv) / 65535 * span + meta.lo;
  };
  const heightAt = (wx, wz) => {            // world x/z -> world y
    const e = wx + cx, n = cz - wz, u = (e - meta.near.x0) / meta.near.size, v = (n - meta.near.z0) / meta.near.size;
    if (u >= 0 && u <= 1 && v >= 0 && v <= 1) return grid(nearH, N, u * (N - 1), v * (N - 1)) - Y0;
    return grid(farH, M, e / meta.W * (M - 1), n / meta.L * (M - 1)) - Y0;
  };

  /* ---------- renderer and scene ---------- */
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
  const small = Math.min(innerWidth, innerHeight) < 700;
  let dpr = Math.min(devicePixelRatio || 1, small ? 2 : 1.75);
  renderer.setPixelRatio(dpr);
  renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = 1.02;
  const scene = new THREE.Scene();
  const HAZE = new THREE.Color('#c4d3e6');
  scene.fog = new THREE.Fog(HAZE, 260, 6800);
  const camera = new THREE.PerspectiveCamera(50, 1, 0.3, 30000);

  const pmrem = new THREE.PMREMGenerator(renderer);
  const env = pmrem.fromScene(new RoomEnvironment(), 0.04).texture; pmrem.dispose();

  scene.add(new THREE.HemisphereLight('#dbe7ff', '#b39c80', 1.15));
  const sun = new THREE.DirectionalLight('#fff1da', 3.1); sun.position.set(-0.55, 0.62, 0.5); scene.add(sun);

  { // sky dome with a soft horizon
    const g = new THREE.SphereGeometry(20000, 32, 16), c = [], p = g.attributes.position;
    const top = new THREE.Color('#2b56a8'), mid = new THREE.Color('#7ea6dc'), col = new THREE.Color();
    for (let i = 0; i < p.count; i++) {
      const t = clamp(p.getY(i) / 20000, 0, 1);
      col.copy(HAZE).lerp(mid, sstep(0, 0.18, t)).lerp(top, sstep(0.12, 0.75, t)); c.push(col.r, col.g, col.b);
    }
    g.setAttribute('color', new THREE.Float32BufferAttribute(c, 3));
    scene.add(new THREE.Mesh(g, new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.BackSide, fog: false, depthWrite: false })));
    const sc = document.createElement('canvas'); sc.width = sc.height = 128; const x = sc.getContext('2d');
    const gr = x.createRadialGradient(64, 64, 0, 64, 64, 64); gr.addColorStop(0, 'rgba(255,250,235,1)'); gr.addColorStop(.18, 'rgba(255,244,214,.9)'); gr.addColorStop(.4, 'rgba(255,236,190,.22)'); gr.addColorStop(1, 'rgba(255,236,190,0)');
    x.fillStyle = gr; x.fillRect(0, 0, 128, 128);
    const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: new THREE.CanvasTexture(sc), fog: false, depthWrite: false, transparent: true }));
    sp.position.copy(sun.position).multiplyScalar(18000); sp.scale.setScalar(5200); scene.add(sp);
  }

  const canvasTex = (w, h, draw, rep) => {
    const c = document.createElement('canvas'); c.width = w; c.height = h; draw(c.getContext('2d'), w, h);
    const t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.colorSpace = THREE.SRGBColorSpace;
    t.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy()); if (rep) t.repeat.set(rep[0], rep[1]); return t;
  };
  const grain = canvasTex(256, 256, (x, w, h) => {
    const im = x.createImageData(w, h);
    for (let i = 0; i < w * h; i++) { const v = 222 + Math.random() * 33 - (Math.random() < .03 ? 45 : 0); im.data.set([v, v, v, 255], i * 4); }
    x.putImageData(im, 0, 0);
  });

  /* ---------- terrain ---------- */
  const SAND = new THREE.Color('#c4a781'), PALE = new THREE.Color('#d3c0a4'), ROCK = new THREE.Color('#8f7b66'), SNOW = new THREE.Color('#f4f7fb'), LOW = new THREE.Color('#ab987b');
  function terrain(arr, n, e0, n0, sizeE, sizeN, uvScale, map) {
    const pos = new Float32Array(n * n * 3), uv = new Float32Array(n * n * 2), idx = new Uint32Array((n - 1) * (n - 1) * 6);
    for (let j = 0, k = 0; j < n; j++) for (let i = 0; i < n; i++, k++) {
      const e = e0 + i * sizeE / (n - 1), nn = n0 + j * sizeN / (n - 1);
      pos[k * 3] = e - cx; pos[k * 3 + 1] = arr[k] / 65535 * span + meta.lo - Y0; pos[k * 3 + 2] = cz - nn;
      uv[k * 2] = e / uvScale; uv[k * 2 + 1] = nn / uvScale;
    }
    for (let j = 0, q = 0; j < n - 1; j++) for (let i = 0; i < n - 1; i++) {
      const a = j * n + i, b = a + 1, c = a + n, d = c + 1; idx[q++] = a; idx[q++] = b; idx[q++] = d; idx[q++] = a; idx[q++] = d; idx[q++] = c;
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    g.setIndex(new THREE.BufferAttribute(idx, 1)); g.computeVertexNormals();
    const nor = g.attributes.normal, col = new Float32Array(n * n * 3), c = new THREE.Color();
    for (let j = 0, k = 0; j < n; j++) for (let i = 0; i < n; i++, k++) {
      const alt = pos[k * 3 + 1] + Y0, slope = 1 - nor.getY(k), r = hash(i, j), r2 = hash(i * .37 + 9, j * .37 + 4);
      c.copy(LOW).lerp(SAND, sstep(4150, 4400, alt)).lerp(PALE, sstep(4500, 5200, alt + r2 * 200));
      c.lerp(ROCK, sstep(.2, .5, slope + r * .06));
      c.lerp(SNOW, sstep(5080, 5380, alt + r2 * 160) * (1 - sstep(.3, .62, slope)));
      const m = .9 + .2 * r; col[k * 3] = c.r * m; col[k * 3 + 1] = c.g * m; col[k * 3 + 2] = c.b * m;
    }
    g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    return new THREE.Mesh(g, new THREE.MeshLambertMaterial({ vertexColors: true, map }));
  }
  scene.add(terrain(nearH, N, meta.near.x0, meta.near.z0, meta.near.size, meta.near.size, 13, grain));
  scene.add(terrain(farH, M, 0, 0, meta.W, meta.L, 70, null));

  /* ---------- road ---------- */
  const R = meta.route, RN = R.length / 3, STEP = meta.step, LEN = (RN - 1) * STEP;
  const rp = new Float32Array(RN * 3);
  for (let i = 0; i < RN; i++) { rp[i * 3] = R[i * 3] - cx; rp[i * 3 + 1] = R[i * 3 + 1] - Y0; rp[i * 3 + 2] = cz - R[i * 3 + 2]; }
  const at = (s, out) => {               // point on the road, s metres from the start of the section
    const f = clamp(s / STEP, 0, RN - 1.001), i = f | 0, t = f - i, k = i * 3;
    return out.set(lerp(rp[k], rp[k + 3], t), lerp(rp[k + 1], rp[k + 4], t), lerp(rp[k + 2], rp[k + 5], t));
  };
  function ribbon(hw, lift, vScale) {
    const pos = new Float32Array(RN * 6), uv = new Float32Array(RN * 4), idx = new Uint32Array((RN - 1) * 6), nor = new Float32Array(RN * 6);
    for (let i = 0; i < RN; i++) {
      const a = Math.max(i - 1, 0) * 3, b = Math.min(i + 1, RN - 1) * 3;
      let fx = rp[b] - rp[a], fz = rp[b + 2] - rp[a + 2]; const l = Math.hypot(fx, fz) || 1; fx /= l; fz /= l;
      const rx = -fz, rz = fx, k = i * 3, y = rp[k + 1] + lift;
      pos.set([rp[k] - rx * hw, y, rp[k + 2] - rz * hw, rp[k] + rx * hw, y, rp[k + 2] + rz * hw], i * 6);
      nor.set([0, 1, 0, 0, 1, 0], i * 6); uv.set([0, i * STEP / vScale, 1, i * STEP / vScale], i * 4);
      if (i < RN - 1) { const v = i * 2; idx.set([v, v + 1, v + 3, v, v + 3, v + 2], i * 6); }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
    g.setAttribute('uv', new THREE.BufferAttribute(uv, 2)); g.setIndex(new THREE.BufferAttribute(idx, 1)); return g;
  }
  const tarmac = canvasTex(128, 256, (x, w, h) => {
    x.fillStyle = '#3d3d41'; x.fillRect(0, 0, w, h);
    for (let i = 0; i < 2600; i++) { x.fillStyle = `rgba(${Math.random() < .5 ? '255,255,255' : '0,0,0'},${Math.random() * .09})`; x.fillRect(Math.random() * w, Math.random() * h, 2, 2); }
    x.fillStyle = 'rgba(190,170,140,.35)'; x.fillRect(0, 0, 9, h); x.fillRect(w - 9, 0, 9, h);            // dusty edges
    x.fillStyle = 'rgba(235,235,225,.8)'; x.fillRect(11, 0, 3, h); x.fillRect(w - 14, 0, 3, h); x.fillRect(w / 2 - 1.5, 20, 3, 100);
  });
  const road = new THREE.Mesh(ribbon(3.6, 0.08, 9), new THREE.MeshLambertMaterial({ map: tarmac, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }));
  scene.add(road);
  const trailMat = new THREE.MeshBasicMaterial({ color: '#ffb629', transparent: true, opacity: 0, fog: false, depthWrite: false });
  const trail = new THREE.Mesh(ribbon(11, 3, 9), trailMat); trail.visible = false; scene.add(trail);

  { // roadside posts and loose rocks, so speed and scale read
    const dummy = new THREE.Object3D(), p = new THREE.Vector3(), q = new THREE.Vector3();
    const nPost = Math.floor(LEN / 22);
    const posts = new THREE.InstancedMesh(new THREE.BoxGeometry(.2, .85, .2), new THREE.MeshLambertMaterial({ color: '#e9e4d6' }), nPost);
    for (let i = 0; i < nPost; i++) {
      const s = i * 22 + 5; at(s, p); at(s + 2, q); const fx = q.x - p.x, fz = q.z - p.z, l = Math.hypot(fx, fz) || 1, side = i % 2 ? 1 : -1;
      dummy.position.set(p.x + (-fz / l) * 4.5 * side, p.y + .38, p.z + (fx / l) * 4.5 * side); dummy.rotation.set(0, Math.atan2(fx, fz), 0); dummy.scale.setScalar(1); dummy.updateMatrix(); posts.setMatrixAt(i, dummy.matrix);
    }
    scene.add(posts);
    const nRock = small ? 1500 : 2600, rg = new THREE.DodecahedronGeometry(1, 0);
    const rocks = new THREE.InstancedMesh(rg, new THREE.MeshLambertMaterial({ color: '#9c8872', flatShading: true }), nRock);
    for (let i = 0; i < nRock; i++) {
      const s = hash(i, 3) * LEN; at(s, p); const a = hash(i, 7) * 6.283, d = 10 + Math.pow(hash(i, 11), 2) * 110, sc = .2 + Math.pow(hash(i, 5), 3) * 1.7;
      const x = p.x + Math.cos(a) * d, z = p.z + Math.sin(a) * d;
      dummy.position.set(x, heightAt(x, z) + sc * .25, z); dummy.rotation.set(hash(i, 1) * 3, hash(i, 2) * 6, hash(i, 4) * 3); dummy.scale.set(sc, sc * (.5 + hash(i, 9) * .5), sc * (.7 + hash(i, 8) * .6)); dummy.updateMatrix(); rocks.setMatrixAt(i, dummy.matrix);
    }
    scene.add(rocks);
  }

  /* ---------- bike and rider (the game's own model) ---------- */
  const bike = new THREE.Group(), model = new THREE.Group(); bike.add(model); scene.add(bike);
  const gltf = await new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).loadAsync(base + 'bike.glb');
  model.add(gltf.scene);
  gltf.scene.traverse(o => { if (o.isMesh) { o.material.envMap = env; o.material.envMapIntensity = .9; o.material.needsUpdate = true; } });
  gltf.scene.updateMatrixWorld(true);
  const pivotOf = name => {              // spin a part about its own centre, wherever its origin ended up
    const o = gltf.scene.getObjectByName(name); if (!o) return null;
    const c = new THREE.Box3().setFromObject(o).getCenter(new THREE.Vector3()), pv = new THREE.Group();
    pv.position.copy(c); model.add(pv); pv.attach(o); return pv;
  };
  const wheelF = pivotOf('FrontWheel'), wheelR = pivotOf('RearWheel');
  const shadow = new THREE.Mesh(new THREE.PlaneGeometry(1.5, 3.1), new THREE.MeshBasicMaterial({
    transparent: true, depthWrite: false, map: canvasTex(64, 64, (x) => { const g = x.createRadialGradient(32, 32, 2, 32, 32, 32); g.addColorStop(0, 'rgba(0,0,0,.62)'); g.addColorStop(.6, 'rgba(0,0,0,.3)'); g.addColorStop(1, 'rgba(0,0,0,0)'); x.fillStyle = g; x.fillRect(0, 0, 64, 64); }) }));
  shadow.rotation.x = -Math.PI / 2; shadow.position.set(.25, .05, -.1); bike.add(shadow);
  const marker = new THREE.Mesh(new THREE.SphereGeometry(1, 16, 12), new THREE.MeshBasicMaterial({ color: '#fff3c4', fog: false, transparent: true })); marker.visible = false; scene.add(marker);

  // drifting flecks of snow and dust around the camera
  const FL = small ? 260 : 520, flPos = new Float32Array(FL * 3);
  for (let i = 0; i < FL * 3; i++) flPos[i] = (Math.random() - .5) * 60;
  const flG = new THREE.BufferGeometry(); flG.setAttribute('position', new THREE.BufferAttribute(flPos, 3));
  const flecks = new THREE.Points(flG, new THREE.PointsMaterial({ color: '#fff', size: .09, transparent: true, opacity: .55, depthWrite: false }));
  flecks.frustumCulled = false; scene.add(flecks);

  /* ---------- the ride: scroll -> place on the road and camera ---------- */
  const S0 = +(qs.get('s0') || 4250), RIDE = 1750;
  const sOf = p => S0 + RIDE * (sstep(.10, .30, p) * .22 + clamp((p - .2) / .52, 0, 1) * .78) + sstep(.72, 1, p) * 420;
  const loops = new THREE.Vector3(); { const a = new THREE.Vector3(); let n = 0; for (let s = 1800; s < 11200; s += 60) { loops.add(at(s, a)); n++; } loops.divideScalar(n); }
  let AIR0 = 0; { let best = 1e9; for (let k = 0; k < 24; k++) { const g = k / 24 * 6.283, y = heightAt(loops.x + Math.cos(g) * 1050, loops.z + Math.sin(g) * 1050) + heightAt(loops.x + Math.cos(g) * 600, loops.z + Math.sin(g) * 600); if (y < best) { best = y; AIR0 = g; } } }
  const B = new THREE.Vector3(), F = new THREE.Vector3(), Rt = new THREE.Vector3(), tA = new THREE.Vector3(), tB = new THREE.Vector3(), UP = new THREE.Vector3(0, 1, 0);
  const SEG = [[0, 'orbit'], [.15, 'chase'], [.36, 'side'], [.54, 'front'], [.70, 'aerial']], BLEND = .05;
  let side = 1;
  function shot(mode, t, time, pos, look) {
    if (mode === 'orbit') { const a = lerp(.95, -.55, t) + Math.sin(time * .25) * .06; pos.copy(B).addScaledVector(F, Math.cos(a) * 4.9).addScaledVector(Rt, Math.sin(a) * 4.9); pos.y += 1.05; look.copy(B); look.y += .9; }
    else if (mode === 'chase') { pos.copy(B).addScaledVector(F, -6.4).addScaledVector(Rt, .7); pos.y += 2.5; look.copy(B).addScaledVector(F, 9); look.y += 1.2; }
    else if (mode === 'side') { pos.copy(B).addScaledVector(Rt, side * 6.2).addScaledVector(F, 2.2); pos.y += .85; look.copy(B).addScaledVector(F, .9); look.y += 1.1; }
    else if (mode === 'front') { pos.copy(B).addScaledVector(F, 8.5).addScaledVector(Rt, -side * 2.6); pos.y += 1.7; look.copy(B); look.y += 1.0; }
    else { const a = AIR0 + (t - .5) * .55 + Math.sin(time * .1) * .02, r = lerp(1150, 1420, t); pos.set(loops.x + Math.cos(a) * r, loops.y + lerp(470, 680, t), loops.z + Math.sin(a) * r); pos.y = Math.max(pos.y, heightAt(pos.x, pos.z) + 90); look.copy(loops); look.y += 30; }
  }
  const camP = new THREE.Vector3(), camL = new THREE.Vector3(), p1 = new THREE.Vector3(), l1 = new THREE.Vector3(), p2 = new THREE.Vector3(), l2 = new THREE.Vector3();
  let pS = -1, sPrev = null, spin = 0, lean = 0, first = true, time = 0;

  function frame(p, dt) {
    time += dt;
    pS = pS < 0 ? p : pS + (p - pS) * (1 - Math.exp(-dt * 5.5));
    const s = sOf(pS); at(s, B); at(s + 2.5, tA); at(s - 2.5, tB);
    F.subVectors(tA, tB); const pitch = Math.atan2(F.y, Math.hypot(F.x, F.z)); F.y = 0; F.normalize(); Rt.set(-F.z, 0, F.x);
    // curvature -> lean and steering
    at(s + 9, p1); at(s + 3, p2); const ax = p1.x - p2.x, az = p1.z - p2.z; at(s - 3, p1); at(s - 9, p2); const bx = p1.x - p2.x, bz = p1.z - p2.z;
    const turn = Math.atan2(bz * ax - bx * az, bx * ax + bz * az);          // + = turning left
    const ds = sPrev == null ? 0 : s - sPrev; sPrev = s;
    const speed = clamp(Math.abs(ds) / Math.max(dt, .001) / 22, 0, 1);
    lean += (clamp(turn * 1.5, -.55, .55) * (0.25 + .75 * speed) - lean) * (1 - Math.exp(-dt * 7));
    bike.position.copy(B); bike.position.y += .08;
    bike.lookAt(tA.copy(B).add(F).setY(B.y + .08 + Math.tan(pitch)));
    model.rotation.z = -lean;
    spin += ds / .346; if (wheelF) wheelF.rotation.x = spin; if (wheelR) wheelR.rotation.x = spin;
    // which side is uphill: the side camera stands there so the valley is behind the bike
    const want = heightAt(B.x + Rt.x * 9, B.z + Rt.z * 9) > heightAt(B.x - Rt.x * 9, B.z - Rt.z * 9) ? 1 : -1;
    side += (want - side) * (1 - Math.exp(-dt * 1.6));
    // camera
    let i = 0; while (i < SEG.length - 1 && pS >= SEG[i + 1][0]) i++;
    const a = SEG[i][0], b = i < SEG.length - 1 ? SEG[i + 1][0] : 1;
    shot(SEG[i][1], clamp((pS - a) / (b - a), 0, 1), time, p1, l1);
    if (i < SEG.length - 1 && pS > b - BLEND) { shot(SEG[i + 1][1], 0, time, p2, l2); const t = sstep(b - BLEND, b, pS) * .5; p1.lerp(p2, t); l1.lerp(l2, t); }
    if (i > 0 && pS < a + BLEND) { shot(SEG[i - 1][1], 1, time, p2, l2); const t = (1 - sstep(a, a + BLEND, pS)) * .5; p1.lerp(p2, t); l1.lerp(l2, t); }
    p1.x += Math.sin(time * .7) * .06; p1.y += Math.sin(time * .9) * .04;
    const floor = heightAt(p1.x, p1.z) + 1.0; if (p1.y < floor) p1.y = floor;
    const k = first ? 1 : 1 - Math.exp(-dt * 6); camP.lerp(p1, k); camL.lerp(l1, k); first = false;
    camera.position.copy(camP); camera.lookAt(camL);
    // aerial: light up the whole climb
    const air = sstep(.69, .78, pS);
    trail.visible = marker.visible = air > .01; trailMat.opacity = air * .9;
    if (marker.visible) { marker.position.copy(B); marker.position.y += 14; marker.scale.setScalar(16 + Math.sin(time * 4) * 3); marker.material.opacity = air; }
    scene.fog.near = lerp(260, 1500, air); scene.fog.far = lerp(6800, 12000, air);
    // flecks blow past and wrap around the camera
    const fp = flG.attributes.position;
    for (let j = 0; j < FL; j++) {
      let x = fp.getX(j) - dt * 3.2, y = fp.getY(j) - dt * .5, z = fp.getZ(j) + dt * 1.4;
      if (x < -30) x += 60; if (y < -30) y += 60; if (z > 30) z -= 60; fp.setXYZ(j, x, y, z);
    }
    fp.needsUpdate = true; flecks.position.copy(camP); flecks.visible = air < .5;
    renderer.render(scene, camera);
    if (onFrame) onFrame({ p: pS, alt: B.y + Y0, km: meta.km0 + s / 1000 });
  }

  /* ---------- sizing, scrolling, loop ---------- */
  const pin = canvas.parentElement;
  function resize() {
    const w = pin.clientWidth, h = pin.clientHeight; if (!w || !h) return;
    renderer.setSize(w, h, false); camera.aspect = w / h; camera.fov = w / h < .8 ? 64 : w / h < 1.2 ? 56 : 46; camera.updateProjectionMatrix();
  }
  new ResizeObserver(resize).observe(pin); resize();
  const progress = () => { if (forceP != null) return forceP; const r = section.getBoundingClientRect(), span = r.height - innerHeight; return span > 0 ? clamp(-r.top / span, 0, 1) : 0; };
  let live = false, raf = 0, last = 0, slow = 0;
  const dbg = window.__ride = { frames: 0, live: false, err: null };
  function loop(t) {
    raf = 0; dbg.live = live; if (!live) return; dbg.frames++;
    const dt = Math.min((t - last) / 1000 || .016, .05); last = t;
    frame(progress(), dt);
    if (dt > .034) { if (++slow > 45 && dpr > 1) { dpr = Math.max(1, dpr - .5); renderer.setPixelRatio(dpr); resize(); slow = 0; } } else if (slow > 0) slow--;
    raf = requestAnimationFrame(loop);
  }
  new IntersectionObserver(es => { live = es[es.length - 1].isIntersecting; if (live && !raf) { last = performance.now(); raf = requestAnimationFrame(loop); } }, { rootMargin: '200px' }).observe(section);
  frame(progress(), .016); frame(progress(), .016);
  if (onReady) onReady();
  return { frame, renderer };
}
