// 8 misi Harbor Crew (kontak: Jax Marlowe). Setiap misi = urutan stage:
// goto (capai titik), steal (curi mobil bertanda), survive (bertahan),
// timed (drop berwaktu), evade (naikkan wanted lalu hilangkan).
// Selesai semua = KING OF SOLMARA.
import { CFG } from './config.js';

export const MISSION_NAMES = [
  'First Fare',
  'Harbor Package',
  'Getaway Driver',
  'The Gold Vela',
  'The Big Score',
  'Harbor Heist',
  'Heat Breaker',
  'King of Solmara',
];

function stage(type, x, y, label, time = 0) {
  return { type, x, y, label, time, t: time, armed: false };
}

export class MissionRunner {
  constructor(world) {
    this.world = world;
    this.index = 0; // misi aktif 0..7; 8 = semua selesai
    this.stageIdx = 0;
    this.stages = [];
    this.active = false;
    this.message = '';
    this.failed = false;
    this._buildStages();
  }

  _buildStages() {
    const L = this.world.city.landmarks;
    const defs = [
      // 0 — First Fare: jemput penumpang, antar ke Marina Cafe.
      [
        stage('goto', L.farePickup.x, L.farePickup.y, 'Jemput penumpang di Little Vela'),
        stage('goto', L.fareDropoff.x, L.fareDropoff.y, 'Antar ke Marina Cafe'),
      ],
      // 1 — Harbor Package: ambil paket, antar ke drop.
      [
        stage('goto', L.harborOffice.x, L.harborOffice.y, 'Ambil paket di Harbor Office'),
        stage('goto', L.packageDrop.x, L.packageDrop.y, 'Antar paket ke Palm Court'),
      ],
      // 2 — Getaway Driver: curi mobil bertanda, survive 45 dtk, pulang.
      [
        stage('steal', 0, 0, 'Curi mobil bertanda emas'),
        stage('survive', 0, 0, 'Kabur dari polisi — bertahan!', CFG.getawaySurvive),
        stage('goto', L.garage.x, L.garage.y, 'Kembali ke Rosa Garage'),
      ],
      // 3 — The Gold Vela: ke dermaga, ambil emas, kabur.
      [
        stage('goto', L.yachtDock.x, L.yachtDock.y, 'Ke dermaga marina'),
        stage('goto', L.garage.x, L.garage.y, 'Kabur ke Rosa Garage — emas di tangan!'),
      ],
      // 4 — The Big Score: 3 drop berwaktu 60 dtk, lalu pulang.
      [
        stage('timed', L.dropA.x, L.dropA.y, 'Drop 1/3 — Northgate', CFG.bigScoreDropTime),
        stage('timed', L.dropB.x, L.dropB.y, 'Drop 2/3 — The Yards', CFG.bigScoreDropTime),
        stage('timed', L.dropC.x, L.dropC.y, 'Drop 3/3 — East Docks', CFG.bigScoreDropTime),
        stage('goto', L.garage.x, L.garage.y, 'Kembali ke Rosa Garage'),
      ],
      // 5 — Harbor Heist: curi mobil bertanda, antar ke Chop Shop, pulang.
      [
        stage('steal', 0, 0, 'Curi mobil bertanda emas'),
        stage('goto', L.chopShop.x, L.chopShop.y, 'Antar ke Chop Shop'),
        stage('goto', L.garage.x, L.garage.y, 'Kembali ke Rosa Garage'),
      ],
      // 6 — Heat Breaker: ambil paket panas, naikkan wanted ke 4 lalu
      // hilangkan jejak, antar paket.
      [
        stage('goto', L.heatPickup.x, L.heatPickup.y, 'Ambil paket panas di The Yards'),
        stage('evade', 0, 0, 'Naikkan wanted ke 4 lalu hilangkan'),
        stage('goto', L.packageDrop.x, L.packageDrop.y, 'Antar paket ke Palm Court'),
      ],
      // 7 — King of Solmara (finale): 3 drop berwaktu 50 dtk di bawah
      // wanted yang terus naik, lalu pulang.
      [
        stage('timed', L.dropA.x, L.dropA.y, 'Finale 1/3 — Northgate', CFG.finaleDropTime),
        stage('timed', L.dropB.x, L.dropB.y, 'Finale 2/3 — The Yards', CFG.finaleDropTime),
        stage('timed', L.dropC.x, L.dropC.y, 'Finale 3/3 — East Docks', CFG.finaleDropTime),
        stage('goto', L.garage.x, L.garage.y, 'Kembali ke Rosa Garage — KING OF SOLMARA'),
      ],
    ];
    this.stages = defs[this.index] || [];
    this.stageIdx = 0;
    this.failed = false;
  }

  get name() {
    return MISSION_NAMES[this.index] || 'Selesai';
  }

  get reward() {
    return CFG.missionRewards[this.index] || 0;
  }

  get current() {
    return this.stages[this.stageIdx] || null;
  }

  start() {
    this.active = true;
    this._buildStages();
    const s = this.current;
    if (s) this.message = s.label;
    this.world.toast(`Misi ${this.index + 1}: ${this.name} — $${this.reward}`);
    if (this.index === 2 || this.index === 5) this.world.ensureMarkedCar();
    if (this.index === 3) this.world.setWanted(0);
    if (this.index === 7) {
      this.world.alertWanted(2);
      this.world.toast('Finale! Wanted naik tiap drop — jangan sampai ketangkap!');
    }
  }

  fail() {
    this.failed = true;
    this.active = false;
    this.world.toast('Misi gagal — coba lagi dari Jax');
    this.world.showBanner('MISI GAGAL', 'Datang lagi ke Rosa Garage');
  }

  _advance() {
    this.stageIdx++;
    const s = this.current;
    if (!s) {
      this._complete();
      return;
    }
    this.message = s.label;
    this.world.toast(s.label);
    // Efek samping masuk stage tertentu.
    if (this.index === 2 && s.type === 'survive') {
      this.world.alertWanted(2);
      this.world.toast('Polisi mengejarmu! Bertahan 45 detik!');
    }
    if (this.index === 3 && this.stageIdx === 1) {
      this.world.alertWanted(3);
      this.world.toast('Emas The Gold Vela di tangan! Kabur!');
      this.world.audio?.pickup();
    }
    if (this.index === 5 && s.type === 'goto' && this.stageIdx === 1) {
      this.world.alertWanted(2);
      this.world.toast('Alarm Chop Shop berbunyi! Polisi mengejar!');
    }
    if (this.index === 7 && s.type === 'timed') {
      // Tiap drop finale: wanted naik satu tingkat (maks 5).
      this.world.alertWanted(Math.min(CFG.maxWanted, this.world.wanted + 1));
    }
  }

  _complete() {
    const reward = this.reward;
    this.world.player.cash += reward;
    this.world.audio?.missionDone();
    this.world.showBanner('MISI SELESAI', `${this.name}  +$${reward}`);
    this.world.completed[this.index] = true;
    this.world.save();
    this.index++;
    this.active = false;
    if (this.index >= 8) {
      this.world.win = true;
      this.world.showBanner('KING OF SOLMARA', 'Semua misi Harbor Crew selesai!');
      return;
    }
    // Misi berikut langsung siap di garage.
    this._buildStages();
  }

  update(dt) {
    if (!this.active || this.world.win) return;
    const w = this.world;
    const p = w.player;
    const s = this.current;
    if (!s) return;
    const d = Math.hypot(p.x - s.x, p.y - s.y);
    switch (s.type) {
      case 'goto': {
        if (d < 60) this._advance();
        break;
      }
      case 'steal': {
        // Target = mobil bertanda; stage selesai saat pemain di dalamnya.
        const car = w.markedCar;
        if (car) {
          s.x = car.x;
          s.y = car.y;
          if (!p.onFoot && p.car === car) this._advance();
        }
        break;
      }
      case 'survive': {
        s.t -= dt;
        this.message = `Bertahan! ${Math.max(0, Math.ceil(s.t))} dtk`;
        if (s.t <= 0) this._advance();
        break;
      }
      case 'timed': {
        s.t -= dt;
        this.message = `${s.label} — ${Math.max(0, Math.ceil(s.t))} dtk`;
        if (d < 60) {
          w.audio?.pickup();
          this._advance();
        } else if (s.t <= 0) {
          this.fail();
        }
        break;
      }
      case 'evade': {
        // Naikkan wanted ke 4 (bikin onar), lalu hilangkan sampai 0.
        if (w.wanted >= 4 && !s.armed) {
          s.armed = true;
          this.world.toast('Wanted 4! Sekarang hilangkan jejakmu!');
        }
        if (s.armed) {
          this.message = `Wanted ${w.wanted} — hilangkan jejak!`;
          if (w.wanted === 0) this._advance();
        } else {
          this.message = 'Bikin onar sampai wanted 4 — curi mobil / tabrak di depan polisi!';
        }
        break;
      }
      default:
        break;
    }
  }

  objectiveText() {
    if (this.index >= 8) return 'Semua misi selesai — KING OF SOLMARA';
    if (!this.active) return `Misi ${this.index + 1}: ${this.name} — mulai di Rosa Garage`;
    return this.message;
  }

  targetPos() {
    const s = this.current;
    if (!s || !this.active) return null;
    return { x: s.x, y: s.y };
  }
}
