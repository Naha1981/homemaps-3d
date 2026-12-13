/* Greenside in 3D — a street-level world built from OpenStreetMap, with one real listing pinned in it. */
import * as THREE from 'https://unpkg.com/three@0.181.0/build/three.module.min.js';

const LISTING = {
  x: 0, z: 0,
  address: '99 Clovelly Road, Greenside',
  price: 'R 3 900 000',
  ref: '117846205',
  url: 'https://www.property24.com/for-sale/greenside/johannesburg/gauteng/4386/117846205'
};

const MODES = {
  walk:  { eye: 1.7,  speed: 2.4,  pitch: -0.16, turn: 1.5, label: 'Walk' },
  cycle: { eye: 1.7,  speed: 7.5,  pitch: -0.13, turn: 1.4, label: 'Cycle' },
  drive: { eye: 1.75, speed: 15,   pitch: -0.14, turn: 1.2, label: 'Drive' },
  fly:   { eye: 95,   speed: 30,   pitch: -0.46, turn: 1.0, label: 'Fly' }
};

const SUN = new THREE.Vector3(0.46, 0.76, 0.46).normalize();
const COL = {
  ground: 0xe0dfd6, road: 0xfaf9f6, roadEdge: 0xd6d3c9,
  wall: [0.965, 0.955, 0.930], roof: [0.905, 0.892, 0.865],
  water: 0xb3c8d3, sky: 0xeceae2
};
const GREEN = {
  park: 0xcbdab9, garden: 0xd2ddc4, pitch: 0xcbd9bb, golf_course: 0xc4d6b4, grass: 0xcfdbc0,
  forest: 0xbfd2b2, wood: 0xbfd2b2, cemetery: 0xd2dac6, recreation_ground: 0xcddabf,
  village_green: 0xcbdab9, meadow: 0xd4ddc4, scrub: 0xcfdac0, playground: 0xcddabf, orchard: 0xd0dcc2
};

let renderer, scene, camera, pinEl, clock;
let world = null;
const state = { mode: 'fly', x: 0, z: 215, bearing: 0, pitch: -0.50, eye: 170, speed: 0 };
const want = { pitch: -0.50, eye: 170 };
const input = { f: 0, t: 0 };
const keys = {};
let drag = null, tween = null, ready = false;
let grid = new Map(), CELL = 40;

const $ = id => document.getElementById(id);
const clamp = (v, a, b) => v < a ? a : v > b ? b : v;

/* ---------------- world geometry ---------------- */

function tri(out, a, b, c, col, shade) {
  const ux = b[0] - a[0], uz = b[1] - a[1], vx = c[0] - a[0], vz = c[1] - a[1];
  let ny = ux * vz - uz * vx;
  const flip = ny < 0;
  const P = out.pos, C = out.col;
  const push = p => { P.push(p[0], 0, p[1]); };
  const order = flip ? [a, c, b] : [a, b, c];
  for (const p of order) { P.push(p[0], out.y, p[1]); C.push(col[0] * shade, col[1] * shade, col[2] * shade); }
}

function addFlat(out, polys, y, colorOrMap) {
  for (const poly of polys) {
    const p = poly.p || poly;
    const pts = [];
    for (let i = 0; i < p.length; i += 2) pts.push([p[i], p[i + 1]]);
    if (pts.length < 3) continue;
    const contour = pts.map(q => new THREE.Vector2(q[0], q[1]));
    let faces;
    try { faces = THREE.ShapeUtils.triangulateShape(contour, []); } catch (e) { continue; }
    let c = colorOrMap;
    if (typeof colorOrMap === 'object' && !Array.isArray(colorOrMap)) c = colorOrMap[poly.k] || 0xcbdab9;
    const col = new THREE.Color(c);
    for (const f of faces) tri({ pos: out.pos, col: out.col, y }, pts[f[0]], pts[f[1]], pts[f[2]], [col.r, col.g, col.b], 1);
  }
}

function addRoads(out, roads) {
  const col = new THREE.Color(COL.road), edge = new THREE.Color(COL.roadEdge);
  for (const r of roads) {
    const p = r.p, hw = r.w / 2;
    for (let i = 0; i + 3 < p.length; i += 2) {
      const x1 = p[i], z1 = p[i + 1], x2 = p[i + 2], z2 = p[i + 3];
      let dx = x2 - x1, dz = z2 - z1;
      const len = Math.hypot(dx, dz);
      if (len < 0.01) continue;
      dx /= len; dz /= len;
      const nx = -dz, nz = dx;
      const A = [x1 + nx * hw, z1 + nz * hw], B = [x2 + nx * hw, z2 + nz * hw];
      const C2 = [x2 - nx * hw, z2 - nz * hw], D = [x1 - nx * hw, z1 - nz * hw];
      const e = r.w > 8 ? 1 : 0.94;
      const kw = r.w >= 5 ? 1.1 : 0;
      if (kw) {
        const A2 = [x1 + nx * (hw + kw), z1 + nz * (hw + kw)], B2 = [x2 + nx * (hw + kw), z2 + nz * (hw + kw)];
        const C3 = [x2 - nx * (hw + kw), z2 - nz * (hw + kw)], D2 = [x1 - nx * (hw + kw), z1 - nz * (hw + kw)];
        const kc = [edge.r, edge.g, edge.b];
        tri(out, A2, B2, C3, kc, 1); tri(out, A2, C3, D2, kc, 1);
      }
      tri(out, A, B, C2, [col.r, col.g, col.b], e);
      tri(out, A, C2, D, [col.r, col.g, col.b], e);
    }
  }
}

function addBuildings(out, buildings, shadowOut) {
  for (const b of buildings) {
    const p = b.p, h = b.h;
    const pts = [];
    for (let i = 0; i < p.length; i += 2) pts.push([p[i], p[i + 1]]);
    if (pts.length < 3) continue;
    // walls
    for (let i = 0; i < pts.length; i++) {
      const a = pts[i], c = pts[(i + 1) % pts.length];
      let dx = c[0] - a[0], dz = c[1] - a[1];
      const len = Math.hypot(dx, dz);
      if (len < 0.02) continue;
      dx /= len; dz /= len;
      let nx = -dz, nz = dx;
      // pick the normal pointing away from the centroid
      let cx = 0, cz = 0;
      for (const q of pts) { cx += q[0]; cz += q[1]; }
      cx /= pts.length; cz /= pts.length;
      if (nx * (a[0] - cx) + nz * (a[1] - cz) < 0) { nx = -nx; nz = -nz; }
      const shade = 0.44 + 0.56 * Math.max(0, nx * SUN.x + nz * SUN.z);
      const col = [COL.wall[0], COL.wall[1], COL.wall[2]];
      const P = out.pos, C = out.col;
      const quad = [
        [a[0], a[1], 0], [c[0], c[1], 0], [c[0], c[1], h], [a[0], a[1], h]
      ];
      const pushV = v => { P.push(v[0], v[2], v[1]); C.push(col[0] * shade, col[1] * shade, col[2] * shade); };
      pushV(quad[0]); pushV(quad[1]); pushV(quad[2]);
      pushV(quad[0]); pushV(quad[2]); pushV(quad[3]);
      // contact shadow band at the base
      const band = Math.min(0.45, h * 0.12);
      const dark = 0.42 * shade;
      const P2 = out.pos, C2 = out.col;
      const b0 = [a[0], a[1], 0], b1 = [c[0], c[1], 0], b2 = [c[0], c[1], band], b3 = [a[0], a[1], band];
      const pushB = v => { P2.push(v[0], v[2], v[1]); C2.push(col[0] * dark, col[1] * dark, col[2] * dark); };
      pushB(b0); pushB(b1); pushB(b2); pushB(b0); pushB(b2); pushB(b3);
    }
    // roof
    const contour = pts.map(q => new THREE.Vector2(q[0], q[1]));
    let faces;
    try { faces = THREE.ShapeUtils.triangulateShape(contour, []); } catch (e) { faces = null; }
    const roofShade = 0.94 + 0.06 * SUN.y;
    const P = out.pos, C = out.col;
    const pushV = v => { P.push(v[0], h + 0.02, v[1]); C.push(COL.roof[0] * roofShade, COL.roof[1] * roofShade, COL.roof[2] * roofShade); };
    if (faces) {
      for (const f of faces) { pushV(pts[f[0]]); pushV(pts[f[1]]); pushV(pts[f[2]]); }
    }
  }
}

function buildWorld(data) {
  const group = new THREE.Group();

  const ground = new THREE.Mesh(
    new THREE.PlaneGeometry(7000, 7000),
    new THREE.MeshBasicMaterial({ color: COL.ground })
  );
  ground.rotation.x = -Math.PI / 2;
  group.add(ground);

  const flat = { pos: [], col: [], y: 0.02 };
  addFlat(flat, data.green, 0.02, GREEN);
  addFlat(flat, data.water, 0.03, COL.water);
  addRoads(flat, data.roads);
  const flatGeo = new THREE.BufferGeometry();
  flatGeo.setAttribute('position', new THREE.Float32BufferAttribute(flat.pos, 3));
  flatGeo.setAttribute('color', new THREE.Float32BufferAttribute(flat.col, 3));
  group.add(new THREE.Mesh(flatGeo, new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide })));

  const b = { pos: [], col: [] };
  addBuildings(b, data.buildings);
  const bGeo = new THREE.BufferGeometry();
  bGeo.setAttribute('position', new THREE.Float32BufferAttribute(b.pos, 3));
  bGeo.setAttribute('color', new THREE.Float32BufferAttribute(b.col, 3));
  bGeo.computeBoundingSphere();
  group.add(new THREE.Mesh(bGeo, new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide })));

  // collision grid
  data.buildings.forEach(bd => {
    const p = bd.p, pts = [];
    let minx = 1e9, maxx = -1e9, minz = 1e9, maxz = -1e9;
    for (let i = 0; i < p.length; i += 2) {
      pts.push([p[i], p[i + 1]]);
      minx = Math.min(minx, p[i]); maxx = Math.max(maxx, p[i]);
      minz = Math.min(minz, p[i + 1]); maxz = Math.max(maxz, p[i + 1]);
    }
    const rec = { pts, minx, maxx, minz, maxz };
    for (let cx = Math.floor(minx / CELL); cx <= Math.floor(maxx / CELL); cx++) {
      for (let cz = Math.floor(minz / CELL); cz <= Math.floor(maxz / CELL); cz++) {
        const k = cx + ',' + cz;
        if (!grid.has(k)) grid.set(k, []);
        grid.get(k).push(rec);
      }
    }
  });

  return group;
}

function insideBuilding(x, z) {
  const cx = Math.floor(x / CELL), cz = Math.floor(z / CELL);
  for (let i = cx - 1; i <= cx + 1; i++) {
    for (let j = cz - 1; j <= cz + 1; j++) {
      const cell = grid.get(i + ',' + j);
      if (!cell) continue;
      for (const b of cell) {
        if (x < b.minx || x > b.maxx || z < b.minz || z > b.maxz) continue;
        const pts = b.pts;
        let hit = false;
        for (let k = 0, l = pts.length - 1; k < pts.length; l = k++) {
          const xi = pts[k][0], zi = pts[k][1], xj = pts[l][0], zj = pts[l][1];
          if ((zi > z) !== (zj > z) && x < (xj - xi) * (z - zi) / (zj - zi) + xi) hit = !hit;
        }
        if (hit) return true;
      }
    }
  }
  return false;
}

/* ---------------- home spot on the street outside the house ---------------- */

let home = { x: 0, z: 24, bearing: 0 };

function clearView(x, z) {
  const steps = 24;
  for (let i = 1; i < steps; i++) {
    const t = (i / steps) * 0.9;
    if (insideBuilding(x + (0 - x) * t, z + (0 - z) * t)) return false;
  }
  return true;
}

function computeHome(data) {
  const TARGET = 30;
  let best = null, fallback = null;
  for (const r of data.roads) {
    if (r.w < 5) continue;
    for (let i = 0; i + 3 < r.p.length; i += 2) {
      const x1 = r.p[i], z1 = r.p[i + 1], x2 = r.p[i + 2], z2 = r.p[i + 3];
      const dx = x2 - x1, dz = z2 - z1;
      const len = Math.hypot(dx, dz);
      if (len < 0.5) continue;
      const steps = Math.max(1, Math.ceil(len / 3));
      for (let k = 0; k <= steps; k++) {
        const px = x1 + dx * (k / steps), pz = z1 + dz * (k / steps);
        const d = Math.hypot(px, pz);
        if (d < 14 || d > 70) continue;
        const score = Math.abs(d - TARGET);
        if (!fallback || score < fallback.score) fallback = { score, x: px, z: pz };
        if (clearView(px, pz) && (!best || score < best.score)) best = { score, x: px, z: pz };
      }
    }
  }
  const pick = best || fallback;
  if (!pick) return;
  home = { x: pick.x, z: pick.z, bearing: Math.atan2(-pick.x, pick.z) };
}

/* ---------------- camera and input ---------------- */

function applyCamera() {
  camera.position.set(state.x, state.eye, state.z);
  camera.rotation.order = 'YXZ';
  camera.rotation.y = -state.bearing;
  camera.rotation.x = state.pitch;
}

function setMode(mode) {
  if (!MODES[mode]) return;
  const fromAir = state.eye > 25;
  state.mode = mode;
  if (fromAir && MODES[mode].eye < 5) {
    tween = {
      from: { x: state.x, z: state.z, bearing: state.bearing },
      to: { x: home.x, z: home.z, bearing: home.bearing },
      t0: performance.now(), dur: 900
    };
  }
  const m = MODES[mode];
  want.eye = m.eye;
  want.pitch = m.pitch;
  document.querySelectorAll('#modes button').forEach(b => {
    b.setAttribute('aria-pressed', b.getAttribute('data-mode') === mode ? 'true' : 'false');
  });
  $('stick-label').textContent = m.label;
  $('hint').classList.remove('on');
}

function tick() {
  requestAnimationFrame(tick);
  if (!ready) return;
  const dt = Math.min(0.06, clock.getDelta());
  const m = MODES[state.mode];

  let f = input.f, t = input.t;
  if (keys.w || keys.ArrowUp) f = 1;
  if (keys.s || keys.ArrowDown) f = -1;
  if (keys.a || keys.ArrowLeft) t = -1;
  if (keys.d || keys.ArrowRight) t = 1;

  if (tween) {
    const p = clamp((performance.now() - tween.t0) / tween.dur, 0, 1);
    const e = p < 0.5 ? 2 * p * p : 1 - Math.pow(-2 * p + 2, 2) / 2;
    state.x = tween.from.x + (tween.to.x - tween.from.x) * e;
    state.z = tween.from.z + (tween.to.z - tween.from.z) * e;
    state.bearing = tween.from.bearing + (tween.to.bearing - tween.from.bearing) * e;
    if (p >= 1) tween = null;
  }

  if (t) state.bearing += t * m.turn * dt;
  if (f) {
    const sp = m.speed * Math.min(1, Math.abs(f)) * (f < 0 ? -1 : 1);
    const dx = Math.sin(state.bearing) * sp * dt;
    const dz = -Math.cos(state.bearing) * sp * dt;
    const nx = state.x + dx, nz = state.z + dz;
    if (state.mode === 'fly' || state.eye > 6) { state.x = nx; state.z = nz; }
    else {
      if (!insideBuilding(nx, state.z)) state.x = nx;
      if (!insideBuilding(state.x, nz)) state.z = nz;
    }
  }

  const k = 1 - Math.exp(-dt * 4.5);
  state.eye += (want.eye - state.eye) * k;
  state.pitch += (want.pitch - state.pitch) * k;
  applyCamera();
  updatePin();
  renderer.render(scene, camera);
}

function updatePin() {
  if (!pinEl) return;
  const v = new THREE.Vector3(LISTING.x, 0, LISTING.z).project(camera);
  const dist = Math.hypot(state.x - LISTING.x, state.z - LISTING.z);
  const behind = v.z > 1 || v.z < -1;
  if (behind || dist > 900) { pinEl.style.display = 'none'; return; }
  pinEl.style.display = 'flex';
  const sx = (v.x * 0.5 + 0.5) * window.innerWidth;
  const sy = (-v.y * 0.5 + 0.5) * window.innerHeight;
  const s = clamp(120 / Math.max(24, dist), 0.62, 1.15);
  pinEl.style.transform = 'translate(-50%,-100%) translate(' + sx.toFixed(1) + 'px,' + sy.toFixed(1) + 'px) scale(' + s.toFixed(2) + ')';
}

/* ---------------- UI ---------------- */

function openSheet() { $('sheet').classList.add('open'); }
function closeSheet() { $('sheet').classList.remove('open'); }

function bind() {
  document.querySelectorAll('#modes button').forEach(b => {
    b.addEventListener('click', () => setMode(b.getAttribute('data-mode')));
  });

  const stick = $('stick'), knob = $('knob');
  let sid = null;
  const move = ev => {
    const r = stick.getBoundingClientRect();
    const radius = r.width / 2 - 22;
    let dx = ev.clientX - (r.left + r.width / 2);
    let dy = ev.clientY - (r.top + r.height / 2);
    const len = Math.hypot(dx, dy) || 1;
    const cl = Math.min(len, radius);
    dx = dx / len * cl; dy = dy / len * cl;
    knob.style.transform = 'translate(' + dx + 'px,' + dy + 'px)';
    input.t = dx / radius;
    input.f = -dy / radius;
  };
  stick.addEventListener('pointerdown', ev => { sid = ev.pointerId; stick.setPointerCapture(ev.pointerId); move(ev); ev.preventDefault(); });
  stick.addEventListener('pointermove', ev => { if (ev.pointerId === sid) move(ev); });
  const end = ev => { if (ev.pointerId !== sid) return; sid = null; input.f = 0; input.t = 0; knob.style.transform = 'translate(0,0)'; };
  stick.addEventListener('pointerup', end);
  stick.addEventListener('pointercancel', end);

  const cv = () => renderer.domElement;
  window.addEventListener('pointerdown', ev => {
    if (ev.target.closest && (ev.target.closest('#stick') || ev.target.closest('#card') ||
      ev.target.closest('#modes') || ev.target.closest('#rail') || ev.target.closest('#sheet') ||
      ev.target.closest('#about') || ev.target.closest('.pin'))) return;
    drag = { id: ev.pointerId, x: ev.clientX, y: ev.clientY };
  });
  window.addEventListener('pointermove', ev => {
    if (!drag || ev.pointerId !== drag.id) return;
    const dx = ev.clientX - drag.x, dy = ev.clientY - drag.y;
    drag.x = ev.clientX; drag.y = ev.clientY;
    state.bearing += dx * 0.005;
    want.pitch = clamp(want.pitch - dy * 0.004, -1.35, 0.45);
    state.pitch = clamp(state.pitch - dy * 0.004, -1.35, 0.45);
  });
  window.addEventListener('pointerup', ev => { if (drag && ev.pointerId === drag.id) drag = null; });
  window.addEventListener('pointercancel', () => { drag = null; });

  window.addEventListener('keydown', e => {
    if (['w', 'a', 's', 'd', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.key)) { keys[e.key] = true; e.preventDefault(); }
    if (e.key === '1') setMode('walk');
    if (e.key === '2') setMode('cycle');
    if (e.key === '3') setMode('drive');
    if (e.key === '4') setMode('fly');
  });
  window.addEventListener('keyup', e => { keys[e.key] = false; });

  $('cardOpen').addEventListener('click', openSheet);
  $('cardThumb').addEventListener('click', openSheet);
  $('scrim').addEventListener('click', closeSheet);
  $('closeSheet').addEventListener('click', closeSheet);
  $('info').addEventListener('click', () => $('about').classList.add('on'));
  $('aboutClose').addEventListener('click', () => $('about').classList.remove('on'));
  $('recenter').addEventListener('click', () => {
    tween = {
      from: { x: state.x, z: state.z, bearing: state.bearing },
      to: { x: home.x, z: home.z, bearing: home.bearing },
      t0: performance.now(), dur: 1000
    };
  });
  pinEl.addEventListener('click', openSheet);

  const msg = 'Hi, I would like more information about 99 Clovelly Road, Greenside (R 3 900 000, Property24 ref 117846205).';
  const wa = 'https://wa.me/?text=' + encodeURIComponent(msg);
  $('cardWa').setAttribute('href', wa);
  $('sheetWa').setAttribute('href', wa);
  $('sheetLink').setAttribute('href', LISTING.url);

  window.addEventListener('resize', () => {
    camera.aspect = window.innerWidth / window.innerHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(window.innerWidth, window.innerHeight);
  });
}

/* ---------------- boot ---------------- */

async function boot() {
  clock = new THREE.Clock();

  renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.setSize(window.innerWidth, window.innerHeight);
  renderer.setClearColor(0x000000, 0);
  $('map').appendChild(renderer.domElement);

  scene = new THREE.Scene();
  scene.background = null;
  scene.fog = new THREE.Fog(COL.sky, 420, 1900);

  camera = new THREE.PerspectiveCamera(62, window.innerWidth / window.innerHeight, 0.1, 6000);
  applyCamera();

  const res = await fetch('world.json');
  if (!res.ok) throw new Error('world.json ' + res.status);
  const total = Number(res.headers.get('content-length') || 0);
  let loaded = 0;
  const chunks = [];
  const reader = res.body.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    loaded += value.length;
    if (total) $('bar').style.width = Math.round(loaded / total * 70) + '%';
  }
  const buf = new Uint8Array(loaded);
  let off = 0;
  for (const c of chunks) { buf.set(c, off); off += c.length; }
  const data = JSON.parse(new TextDecoder().decode(buf));

  world = buildWorld(data);
  computeHome(data);
  scene.add(world);
  $('bar').style.width = '100%';

  ready = true;
  applyCamera();
  renderer.render(scene, camera);
  setTimeout(() => $('loader').classList.add('gone'), 200);
  setTimeout(() => $('hint').classList.add('on'), 1200);
  setTimeout(() => $('hint').classList.remove('on'), 9000);
  requestAnimationFrame(tick);
}

pinEl = document.querySelector('.pin');
window.__dbg = () => ({ state: { ...state }, home, eye: state.eye });
bind();
boot().catch(err => {
  console.error(err);
  $('fatalmsg').textContent = 'The 3D world did not load. Check the connection and reload. (' + err.message + ')';
  $('fatal').classList.add('on');
  $('loader').classList.add('gone');
});
