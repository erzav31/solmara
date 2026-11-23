// Mobil, pejalan kaki, polisi. Semua update menerima `world` apa adanya
// (tanpa import world.js) supaya modul ini bisa dipakai logic test.
import { CFG } from './config.js';
import { isBlocked, isRoadAt, inBuilding, snapToRoad, freeRoadPoint, freeRoadPointMin, hasLineOfSight } from './city.js';

const CAR_COLORS = ['#c0392b', '#2980b9', '#f39c12', '#27ae60', '#8e44ad', '#dfe6e9', '#2d3436', '#e17055', '#00b8a9'];
const PED_COLORS = ['#e74c3c', '#3498db', '#f1c40f', '#2ecc71', '#9b59b6', '#fd79a8', '#e67e22', '#1abc9c'];

let nextId = 1;

export function makeCar(x, y, angle, kind, color) {
  return {
    id: nextId++,
    x, y,
    angle,
    speed: 0,
    kind, // parked | traffic | pd | player
    color: color || CAR_COLORS[Math.floor(Math.random() * CAR_COLORS.length)],
    hp: kind === 'pd' ? 220 : 120,
    steer: 0,
    crashCd: 0,
    ramCd: 0,
    shootCd: 0,
    len: 46,
    wid: 22,
    patrol: false, // mobil PD patroli cruising (wanted 0)
    roadblock: false, // mobil PD parkir melintang (wanted >= 3)
    unstuckT: 0, // sedang mundur keluar dari mentok gedung
    backup: false, // giliran manuver lepas-mentok berikutnya = mundur
  };
}

export function makePed(x, y) {
  return {
    id: nextId++,
    x, y,
    angle: Math.random() * Math.PI * 2,
    speed: 0,
    state: 'walk', // walk | flee | down
    hp: 50,
    color: PED_COLORS[Math.floor(Math.random() * PED_COLORS.length)],
    dir: Math.random() * Math.PI * 2,
    dirT: 0,
    fleeT: 0,
  };
}

export function makeFootCop(x, y) {
  return {
    id: nextId++,
    x, y,
    angle: 0,
    speed: 0,
    state: 'patrol', // patrol | chase | giveup
    hp: 100,
    lastSeen: -99,
    lastSeenX: x, // posisi terakhir pemain terlihat (LOS)
    lastSeenY: y,
    bustT: 0,
    shootCd: 0,
    dir: Math.random() * Math.PI * 2,
    dirT: 0,
  };
}

// Geser lingkaran (radius r) ke (nx, ny); sumbu dipisah supaya geser di dinding.
export function tryMove(city, e, nx, ny, r) {
  if (!isBlocked(city, nx + Math.sign(nx - e.x) * r, e.y) && !isBlocked(city, nx, e.y + r) && !isBlocked(city, nx, e.y - r)) {
    e.x = nx;
  } else if (!isBlocked(city, e.x + Math.sign(nx - e.x) * r, e.y)) {
    e.x = nx;
  }
  if (!isBlocked(city, e.x, ny + Math.sign(ny - e.y) * r) && !isBlocked(city, e.x + r, ny) && !isBlocked(city, e.x - r, ny)) {
    e.y = ny;
  } else if (!isBlocked(city, e.x, e.y + Math.sign(ny - e.y) * r)) {
    e.y = ny;
  }
}

export function dist(a, b) {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

// Fisika mobil arcade: throttle -1..1, steer -1..1, handbrake = drift.
export function stepCar(car, throttle, steer, handbrake, dt) {
  const maxSpd = CFG.carMax;
  if (throttle > 0) car.speed += CFG.carAccel * throttle * dt;
  else if (throttle < 0) {
    if (car.speed > 5) car.speed -= CFG.carBrake * dt;
    else car.speed += CFG.carReverse * dt * throttle; // throttle -1 = mundur
  } else {
    car.speed -= Math.sign(car.speed) * CFG.carDrag * Math.abs(car.speed) * dt * 2;
    if (Math.abs(car.speed) < 4) car.speed = 0;
  }
  if (handbrake) car.speed *= Math.max(0, 1 - 2.2 * dt);
  car.speed = Math.max(-CFG.carReverse, Math.min(maxSpd, car.speed));
  const turnRate = CFG.carTurn * Math.min(1, Math.abs(car.speed) / 180) * (handbrake ? 1.7 : 1);
  car.angle += steer * turnRate * Math.sign(car.speed) * dt;
  return car;
}

export function moveCar(city, car, dt) {
  const nx = car.x + Math.cos(car.angle) * car.speed * dt;
  const ny = car.y + Math.sin(car.angle) * car.speed * dt;
  const r = 16;
  // Cek hidung + ekor supaya mobil tidak menembus gedung.
  const noseX = nx + Math.cos(car.angle) * 20;
  const noseY = ny + Math.sin(car.angle) * 20;
  const tailX = nx - Math.cos(car.angle) * 20;
  const tailY = ny - Math.sin(car.angle) * 20;
  if (!isBlocked(city, noseX, noseY) && !isBlocked(city, tailX, tailY) && !isBlocked(city, nx, ny)) {
    car.x = nx;
    car.y = ny;
    return true;
  }
  // Terjepit: hidung/ekor/pusat SUDAH di dalam gedung (rotasi tanpa cek
  // tabrakan bisa menyangkutkan mobil di sudut gedung). Dorong keluar
  // sepanjang sumbu penetrasi terkecil — tanpa ini mobil macet total karena
  // tiap frame bergerak kurang dari kedalaman jepitan.
  if (pushOutOfBuilding(city, car)) return true;
  // Menabrak: berhenti, pantul sedikit.
  if (Math.abs(car.speed) > 120) car.speed *= -0.25;
  else car.speed = 0;
  return false;
}

// Dorong mobil keluar dari gedung bila salah satu titiknya sudah di dalam.
// Kembalikan true bila ada dorongan (mobil berpindah).
function pushOutOfBuilding(city, car) {
  let pushed = false;
  const pts = [
    { x: car.x + Math.cos(car.angle) * 20, y: car.y + Math.sin(car.angle) * 20 },
    { x: car.x, y: car.y },
    { x: car.x - Math.cos(car.angle) * 20, y: car.y - Math.sin(car.angle) * 20 },
  ];
  for (const pt of pts) {
    const b = inBuilding(city, pt.x, pt.y);
    if (!b) continue;
    const left = pt.x - b.x;
    const right = b.x + b.w - pt.x;
    const top = pt.y - b.y;
    const bottom = b.y + b.h - pt.y;
    const m = Math.min(left, right, top, bottom);
    if (m === left) car.x -= left + 1;
    else if (m === right) car.x += right + 1;
    else if (m === top) car.y -= top + 1;
    else car.y += bottom + 1;
    pushed = true;
  }
  return pushed;
}

// Mobil parkir di bahu jalan, sejajar arah jalan (tidak pernah di gedung).
export function spawnParkedCars(world, count, avoid = []) {
  const { city, rng } = world;
  let placed = 0;
  for (let tries = 0; tries < count * 30 && placed < count; tries++) {
    const p = freeRoadPoint(city, rng, rng.range(200, 3000), rng.range(200, 2200), 300);
    if (avoid.some((a) => Math.hypot(a.x - p.x, a.y - p.y) < 90)) continue;
    if (world.cars.some((c) => Math.hypot(c.x - p.x, c.y - p.y) < 70)) continue;
    // Arah sejajar jalan: kalau di avenue (x dekat jalan vertikal) -> vertikal.
    const onAvenue = city.avenues.some((ax) => Math.abs(p.x - ax) <= CFG.roadHalf);
    const angle = onAvenue ? (rng.chance(0.5) ? Math.PI / 2 : -Math.PI / 2) : rng.chance(0.5) ? 0 : Math.PI;
    const shoulder = onAvenue ? CFG.roadHalf + 12 : 0;
    const px = onAvenue ? p.x + (rng.chance(0.5) ? shoulder : -shoulder) : p.x;
    const py = onAvenue ? p.y : p.y + (rng.chance(0.5) ? CFG.roadHalf + 12 : -CFG.roadHalf - 12);
    if (isBlocked(city, px, py)) continue;
    world.cars.push(makeCar(px, py, angle, 'parked'));
    placed++;
  }
  return placed;
}

export function spawnTrafficCar(world) {
  const { city, rng, player } = world;
  const p = freeRoadPoint(city, rng, player.x, player.y, 700);
  const onAvenue = city.avenues.some((ax) => Math.abs(p.x - ax) <= CFG.roadHalf);
  const angle = onAvenue ? (rng.chance(0.5) ? Math.PI / 2 : -Math.PI / 2) : rng.chance(0.5) ? 0 : Math.PI;
  const car = makeCar(p.x, p.y, angle, 'traffic');
  car.speed = rng.range(140, 220);
  world.cars.push(car);
  return car;
}

export function updateTraffic(world, dt) {
  const { city, player } = world;
  // Jaga ~10 mobil traffic di sekitar pemain.
  const traffic = world.cars.filter((c) => c.kind === 'traffic');
  if (traffic.length < 10) spawnTrafficCar(world);
  for (const car of [...world.cars]) {
    if (car.kind !== 'traffic') continue;
    if (dist(car, player) > 1300) {
      world.cars.splice(world.cars.indexOf(car), 1);
      continue;
    }
    cruiseCar(city, car, dt, 180);
  }
}

// Mobil cruising mengikuti jalan (traffic & patroli PD): lurus di jalannya,
// kadang belok di persimpangan; kalau mentok gedung, lepas dengan manuver
// giliran (hadap jalan + maju pelan, lalu mundur lurus).
function cruiseCar(city, car, dt, cruiseSpeed) {
  if (car.unstuckT > 0) {
    car.unstuckT -= dt;
    car.speed = -120;
    moveCar(city, car, dt);
    return;
  }
  if (isRoadAt(city, car.x + Math.cos(car.angle) * 60, car.y + Math.sin(car.angle) * 60)) {
    // Belok hanya bila jalan silangnya benar ada di depan (persimpangan) —
    // belok di tengah blok membuat mobil masuk ke deretan gedung.
    if (Math.random() < dt * 0.12) {
      const turn = (Math.random() < 0.5 ? 1 : -1) * Math.PI / 2;
      const na = car.angle + turn;
      if (isRoadAt(city, car.x + Math.cos(na) * 60, car.y + Math.sin(na) * 60)) car.angle = na;
    }
  } else {
    // Keluar jalur: belok balik ke jalan terdekat.
    const p = snapToRoad(city, car.x, car.y);
    car.angle = Math.atan2(p.y - car.y, p.x - car.x);
  }
  if (Math.abs(car.speed) < 140) car.speed = cruiseSpeed;
  if (!moveCar(city, car, dt)) {
    // Mentok gedung: mobil berhenti total tidak bisa belok (turnRate ikut
    // speed) — giliran pertama hadap jalan terdekat lalu maju pelan,
    // giliran berikut mundur lurus 0,5 dtk.
    if (car.backup) {
      car.backup = false;
      car.unstuckT = 0.5;
      car.speed = -120;
    } else {
      car.backup = true;
      const p = snapToRoad(city, car.x, car.y);
      car.angle = Math.atan2(p.y - car.y, p.x - car.x);
      car.speed = 120;
    }
  }
}

export function spawnPedestrian(world) {
  const { city, rng, player } = world;
  const p = freeRoadPoint(city, rng, player.x, player.y, 600);
  const ped = makePed(p.x, p.y);
  world.peds.push(ped);
  return ped;
}

export function updatePedestrians(world, dt) {
  const { player } = world;
  const peds = world.peds.filter((p) => p.state !== 'down');
  if (peds.length < 14) spawnPedestrian(world);
  for (const ped of [...world.peds]) {
    if (ped.state === 'down') continue;
    if (dist(ped, player) > 1100) {
      world.peds.splice(world.peds.indexOf(ped), 1);
      continue;
    }
    const threat = nearestThreat(world, ped);
    if (threat && ped.state !== 'flee') {
      ped.state = 'flee';
      ped.fleeT = 2.5;
    }
    if (ped.state === 'flee') {
      ped.fleeT -= dt;
      if (threat) {
        ped.dir = Math.atan2(ped.y - threat.y, ped.x - threat.x);
        ped.speed = 240;
      }
      if (ped.fleeT <= 0) ped.state = 'walk';
    } else {
      ped.dirT -= dt;
      if (ped.dirT <= 0) {
        ped.dir = Math.random() * Math.PI * 2;
        ped.dirT = 1 + Math.random() * 3;
      }
      ped.speed = 55;
    }
    ped.angle = ped.dir;
    const nx = ped.x + Math.cos(ped.dir) * ped.speed * dt;
    const ny = ped.y + Math.sin(ped.dir) * ped.speed * dt;
    tryMove(world.city, ped, nx, ny, 10);
  }
}

function nearestThreat(world, ped) {
  const { player } = world;
  // Mobil pemain yang melaju kencang, atau peluru di dekatnya.
  if (!player.onFoot && player.car && Math.abs(player.car.speed) > 200 && dist(ped, player.car) < 160) return player.car;
  for (const b of world.bullets) {
    if (Math.hypot(b.x - ped.x, b.y - ped.y) < 120) return b;
  }
  return null;
}

// ---- Polisi ----
export function spawnPDCar(world) {
  const { city, rng, player } = world;
  const p = freeRoadPointMin(city, rng, player.x, player.y, 350, 650);
  const car = makeCar(p.x, p.y, Math.atan2(player.y - p.y, player.x - p.x), 'pd', '#1a1a2e');
  car.speed = 300;
  world.pdCars.push(car);
  return car;
}

// Mobil PD patroli: cruising mengikuti jalan saat wanted 0 (bukan diam).
export function spawnPatrolCar(world) {
  const { city, rng, player } = world;
  const p = freeRoadPointMin(city, rng, player.x, player.y, 400, 800);
  const onAvenue = city.avenues.some((ax) => Math.abs(p.x - ax) <= CFG.roadHalf);
  const angle = onAvenue ? (rng.chance(0.5) ? Math.PI / 2 : -Math.PI / 2) : rng.chance(0.5) ? 0 : Math.PI;
  const car = makeCar(p.x, p.y, angle, 'pd', '#1a1a2e');
  car.speed = 170;
  car.patrol = true;
  world.pdCars.push(car);
  return car;
}

// Roadblock: wanted >= 3, 2 mobil PD parkir melintang di jalan di depan
// pemain. Hilang saat wanted < 3; reposisi kalau pemain sudah jauh.
export function updateRoadblock(world, dt) {
  world.roadblockT = Math.max(0, (world.roadblockT || 0) - dt);
  const blocks = world.pdCars.filter((c) => c.roadblock);
  if (world.wanted < CFG.roadblockMinWanted) {
    if (blocks.length) world.pdCars = world.pdCars.filter((c) => !c.roadblock);
    return;
  }
  const p = world.player;
  if (blocks.length) {
    const cx = blocks.reduce((s, c) => s + c.x, 0) / blocks.length;
    const cy = blocks.reduce((s, c) => s + c.y, 0) / blocks.length;
    if (Math.hypot(cx - p.x, cy - p.y) > 1000) {
      world.pdCars = world.pdCars.filter((c) => !c.roadblock);
      world.roadblockT = 0;
    }
    return;
  }
  if (world.roadblockT > 0) return;
  const fx = p.x + Math.cos(p.angle) * 380;
  const fy = p.y + Math.sin(p.angle) * 380;
  const pt = snapToRoad(world.city, fx, fy);
  if (isBlocked(world.city, pt.x, pt.y)) {
    world.roadblockT = 1;
    return;
  }
  const onAvenue = world.city.avenues.some((ax) => Math.abs(pt.x - ax) <= CFG.roadHalf);
  const angle = onAvenue ? 0 : Math.PI / 2;
  const dx = onAvenue ? 0 : 30;
  const dy = onAvenue ? 30 : 0;
  for (const s of [-1, 1]) {
    const car = makeCar(pt.x + dx * s, pt.y + dy * s, angle, 'pd', '#1a1a2e');
    car.speed = 0;
    car.roadblock = true;
    world.pdCars.push(car);
  }
  world.roadblockT = 5;
}

export function spawnFootCop(world) {
  const { city, rng, player } = world;
  const p = freeRoadPointMin(city, rng, player.x, player.y, 280, 450);
  const cop = makeFootCop(p.x, p.y);
  world.footCops.push(cop);
  return cop;
}

export function updatePDCars(world, dt) {
  const { player } = world;
  for (const car of [...world.pdCars]) {
    car.crashCd = Math.max(0, car.crashCd - dt);
    car.ramCd = Math.max(0, car.ramCd - dt);
    car.shootCd = Math.max(0, car.shootCd - dt);
    const d = dist(car, player);
    // Roadblock: parkir melintang, diam di tempat (lampu tetap berkedip).
    if (car.roadblock) continue;
    // Wanted 0: patroli cruising mengikuti jalan; pengejar menyerah.
    if (world.wanted === 0) {
      if (car.patrol) {
        cruiseCar(world.city, car, dt, 170);
        continue;
      }
      const away = Math.atan2(car.y - player.y, car.x - player.x);
      let diff = away - car.angle;
      while (diff > Math.PI) diff -= Math.PI * 2;
      while (diff < -Math.PI) diff += Math.PI * 2;
      stepCar(car, 1, Math.max(-1, Math.min(1, diff * 2)), false, dt);
      moveCar(world.city, car, dt);
      if (d > 900) world.pdCars.splice(world.pdCars.indexOf(car), 1);
      continue;
    }
    // Wanted > 0: patroli ikut mengejar.
    car.patrol = false;
    const targetAngle = Math.atan2(player.y - car.y, player.x - car.x);
    let diff = targetAngle - car.angle;
    while (diff > Math.PI) diff -= Math.PI * 2;
    while (diff < -Math.PI) diff += Math.PI * 2;
    const steer = Math.max(-1, Math.min(1, diff * 2));
    const throttle = d > 60 ? 1 : 0.4;
    stepCar(car, throttle, steer, false, dt);
    moveCar(world.city, car, dt);
    // Menabrak pemain: damage + dorong mundur, ada cooldown.
    const target = player.onFoot ? player : player.car;
    if (target && Math.hypot(car.x - target.x, car.y - target.y) < 46 && car.ramCd <= 0) {
      car.ramCd = CFG.pdRamCooldown;
      world.damagePlayer(CFG.pdRamDamage, 'ram');
      if (!player.onFoot && player.car) {
        player.car.speed *= -0.3;
        player.car.x += Math.cos(car.angle) * 24;
        player.car.y += Math.sin(car.angle) * 24;
      }
      world.audio?.crash();
    }
    // Menembak dari dekat, akurasi 50%.
    if (d < CFG.pdShootRange && car.shootCd <= 0 && player.hp > 0) {
      car.shootCd = CFG.pdShootCooldown;
      if (Math.random() < CFG.pdShootAccuracy) {
        world.damagePlayer(CFG.pdShootDamage, 'shot');
      }
      world.audio?.sirenBlip();
    }
    if (d > 1600) world.pdCars.splice(world.pdCars.indexOf(car), 1);
  }
}

export function updateFootCops(world, dt) {
  const { player } = world;
  for (const cop of [...world.footCops]) {
    cop.shootCd = Math.max(0, cop.shootCd - dt);
    const d = dist(cop, player);
    // LOS: mengejar hanya bila melihat pemain (jarak + garis pandang tidak
    // terhalang gedung), atau bila pemain dalam radius dekat (120).
    const los = hasLineOfSight(world.city, cop.x, cop.y, player.x, player.y);
    const sees = player.hp > 0 && (d < 120 || (d < 620 && los));
    if (sees) {
      cop.lastSeen = world.time;
      cop.lastSeenX = player.x;
      cop.lastSeenY = player.y;
    }
    const lostFor = world.time - cop.lastSeen;
    if (world.wanted > 0 && sees) cop.state = 'chase';
    else if (cop.state === 'chase' && lostFor > CFG.copGiveUpTime) cop.state = 'giveup';
    if (cop.state === 'chase') {
      // Kehilangan jejak: menuju posisi terakhir terlihat, lalu patroli lagi.
      const tx = sees ? player.x : cop.lastSeenX;
      const ty = sees ? player.y : cop.lastSeenY;
      const ang = Math.atan2(ty - cop.y, tx - cop.x);
      cop.angle = ang;
      const spd = 235;
      tryMove(world.city, cop, cop.x + Math.cos(ang) * spd * dt, cop.y + Math.sin(ang) * spd * dt, 10);
      if (!sees && Math.hypot(cop.lastSeenX - cop.x, cop.lastSeenY - cop.y) < 30) {
        cop.state = 'patrol';
      }
      // Membekuk: dekat cukup lama.
      if (d < CFG.footCopBustRange) {
        cop.bustT += dt;
        if (cop.bustT >= CFG.footCopBustTime) {
          world.bustPlayer();
          cop.bustT = 0;
        }
      } else {
        cop.bustT = 0;
      }
      // Pukul pemain dari dekat.
      if (d < 42 && cop.shootCd <= 0) {
        cop.shootCd = CFG.footCopCooldown;
        world.damagePlayer(CFG.footCopDamage, 'hit');
      }
    } else if (cop.state === 'patrol') {
      cop.dirT -= dt;
      if (cop.dirT <= 0) {
        cop.dir = Math.random() * Math.PI * 2;
        cop.dirT = 1 + Math.random() * 3;
      }
      tryMove(world.city, cop, cop.x + Math.cos(cop.dir) * 60 * dt, cop.y + Math.sin(cop.dir) * 60 * dt, 10);
    } else {
      // giveup: berjalan menjauh lalu despawn.
      const ang = Math.atan2(cop.y - player.y, cop.x - player.x);
      tryMove(world.city, cop, cop.x + Math.cos(ang) * 120 * dt, cop.y + Math.sin(ang) * 120 * dt, 10);
      if (d > 900) world.footCops.splice(world.footCops.indexOf(cop), 1);
    }
  }
}
