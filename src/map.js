// Top-down map: airport diagram up close, radio-coverage rings when airborne.

import { AIRPORT, SITES } from './engine.js';
import { lineOfSightNm } from './propagation.js';

const COLORS = {
  bg: '#070b10', grid: '#111a23', gridText: '#3b4a5a', runway: '#3a4552', runwayEdge: '#6b7887',
  taxi: '#2a3542', taxiText: '#c9b45a', apron: '#18212b', hold: '#e8c547', me: '#ffb547',
  traffic: '#d7e1ea', label: '#9fb0c0',
  kestrel: '#5ad1ff', radar: '#a78bfa', harbor: '#f5a524',
};

export class MapView {
  constructor(canvas, world) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.world = world;
    this.center = { x: 0.15, y: 0.2 };
    this.widthNm = 2.4;
    this.zoomMul = 1;
    new ResizeObserver(() => this.resize()).observe(canvas);
    canvas.addEventListener('wheel', e => {
      e.preventDefault();
      this.zoomMul = Math.min(8, Math.max(0.15, this.zoomMul * Math.exp(e.deltaY * 0.0015)));
    }, { passive: false });
    canvas.addEventListener('dblclick', () => { this.zoomMul = 1; });
    this.resize();
  }

  resize() {
    const r = this.canvas.getBoundingClientRect();
    const dpr = window.devicePixelRatio || 1;
    this.w = r.width;
    this.h = r.height;
    this.canvas.width = Math.max(1, r.width * dpr);
    this.canvas.height = Math.max(1, r.height * dpr);
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  get scale() {
    return this.w / this.widthNm; // px per nm
  }

  toScreen(p) {
    return [this.w / 2 + (p.x - this.center.x) * this.scale, this.h / 2 - (p.y - this.center.y) * this.scale];
  }

  _updateCamera(dt) {
    const ac = this.world.ac;
    const onGround = ac.alt < 50;
    const targetW = (onGround ? 2.4 : Math.min(280, Math.max(3, 3 + ac.alt / 22))) * this.zoomMul;
    const targetC = onGround ? { x: 0.15, y: 0.15 } : { x: ac.x, y: ac.y };
    const k = 1 - Math.exp(-dt * 2.5);
    this.widthNm = Math.exp(Math.log(this.widthNm) + (Math.log(targetW) - Math.log(this.widthNm)) * k);
    this.center.x += (targetC.x - this.center.x) * k;
    this.center.y += (targetC.y - this.center.y) * k;
  }

  draw(dt) {
    this._updateCamera(dt);
    const { ctx, w, h } = this;
    ctx.fillStyle = COLORS.bg;
    ctx.fillRect(0, 0, w, h);
    this._grid();
    this._coverage();
    this._airport();
    this._places();
    this._traffic();
    this._me();
    this._scaleBar();
  }

  _grid() {
    const { ctx, w, h } = this;
    const steps = [0.1, 0.25, 0.5, 1, 2, 5, 10, 20, 50, 100];
    const step = steps.find(s => s * this.scale > 90) || 100;
    ctx.strokeStyle = COLORS.grid;
    ctx.lineWidth = 1;
    ctx.beginPath();
    const x0 = this.center.x - this.widthNm / 2;
    const y0 = this.center.y - (h / this.scale) / 2;
    for (let x = Math.floor(x0 / step) * step; x < x0 + this.widthNm + step; x += step) {
      const [sx] = this.toScreen({ x, y: 0 });
      ctx.moveTo(sx, 0);
      ctx.lineTo(sx, h);
    }
    for (let y = Math.floor(y0 / step) * step; y < y0 + h / this.scale + step; y += step) {
      const [, sy] = this.toScreen({ x: 0, y });
      ctx.moveTo(0, sy);
      ctx.lineTo(w, sy);
    }
    ctx.stroke();
  }

  _coverage() {
    const { ctx } = this;
    const me = this.world.antenna();
    for (const [id, site] of Object.entries(SITES)) {
      const r = lineOfSightNm(me.h, site.h);
      const [sx, sy] = this.toScreen(site);
      const inside = Math.hypot(me.x - site.x, me.y - site.y) < r;
      ctx.save();
      ctx.strokeStyle = COLORS[id];
      ctx.globalAlpha = inside ? 0.85 : 0.45;
      ctx.setLineDash([6, 6]);
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(sx, sy, r * this.scale, 0, Math.PI * 2);
      ctx.stroke();
      ctx.globalAlpha = inside ? 0.05 : 0.02;
      ctx.fillStyle = COLORS[id];
      ctx.fill();
      ctx.restore();
      // label on the ring, toward the top
      const ly = sy - r * this.scale;
      if (ly > 16 && ly < this.h && r * this.scale > 60) {
        ctx.fillStyle = COLORS[id];
        ctx.font = '11px ui-monospace, Menlo, monospace';
        ctx.textAlign = 'center';
        ctx.fillText(`${site.label}: ${r.toFixed(0)} nm`, sx, ly - 6);
      }
    }
  }

  _airport() {
    const { ctx } = this;
    const s = this.scale;
    const rw = AIRPORT.runway;
    if (s < 25) {
      const [x, y] = this.toScreen({ x: 0, y: 0 });
      ctx.strokeStyle = COLORS.runwayEdge;
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(x - 1.6 * s / 2 - 3, y);
      ctx.lineTo(x + 1.6 * s / 2 + 3, y);
      ctx.stroke();
      ctx.fillStyle = COLORS.label;
      ctx.font = '11px ui-monospace, Menlo, monospace';
      ctx.textAlign = 'left';
      ctx.fillText('KESTREL', x + 8, y - 8);
      return;
    }
    // apron
    const ap = AIRPORT.apron;
    const [ax, ay] = this.toScreen({ x: ap.x, y: ap.y + ap.h });
    ctx.fillStyle = COLORS.apron;
    ctx.fillRect(ax, ay, ap.w * s, ap.h * s);
    // taxiways
    ctx.strokeStyle = COLORS.taxi;
    ctx.lineWidth = Math.max(3, 0.03 * s);
    ctx.lineCap = 'round';
    for (const tw of AIRPORT.taxiways) {
      ctx.beginPath();
      tw.pts.forEach(([x, y], i) => {
        const [sx, sy] = this.toScreen({ x, y });
        i ? ctx.lineTo(sx, sy) : ctx.moveTo(sx, sy);
      });
      ctx.stroke();
    }
    // runway
    const [x1, y1] = this.toScreen(rw.west);
    const [x2] = this.toScreen(rw.east);
    const rwh = Math.max(5, 0.045 * s);
    ctx.fillStyle = COLORS.runway;
    ctx.fillRect(x1, y1 - rwh / 2, x2 - x1, rwh);
    ctx.strokeStyle = COLORS.runwayEdge;
    ctx.lineWidth = 1;
    ctx.strokeRect(x1, y1 - rwh / 2, x2 - x1, rwh);
    if (s > 120) {
      ctx.setLineDash([10, 8]);
      ctx.beginPath();
      ctx.moveTo(x1 + 30, y1);
      ctx.lineTo(x2 - 30, y1);
      ctx.strokeStyle = '#8b96a3';
      ctx.stroke();
      ctx.setLineDash([]);
    }
    ctx.fillStyle = '#e6edf3';
    ctx.font = `600 ${Math.min(14, Math.max(10, s * 0.03))}px ui-monospace, Menlo, monospace`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('27', x2 - 16, y1);
    ctx.fillText('09', x1 + 16, y1);
    ctx.textBaseline = 'alphabetic';
    // hold-short bars
    const [hx, hy] = this.toScreen(AIRPORT.holdShort);
    ctx.strokeStyle = COLORS.hold;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(hx - 8, hy);
    ctx.lineTo(hx + 8, hy);
    ctx.moveTo(hx - 8, hy + 4);
    ctx.lineTo(hx + 8, hy + 4);
    ctx.stroke();
    // taxiway letters
    if (s > 120) {
      ctx.font = '600 12px ui-monospace, Menlo, monospace';
      ctx.fillStyle = COLORS.taxiText;
      const labels = { A: [0.05, 0.25], B: [0.5, 0.33], C: [0.8, 0.17], D: [-0.8, 0.12] };
      for (const [name, [x, y]] of Object.entries(labels)) {
        const [sx, sy] = this.toScreen({ x, y });
        ctx.fillRect(sx - 8, sy - 8, 16, 16);
        ctx.fillStyle = '#111';
        ctx.fillText(name, sx, sy + 4);
        ctx.fillStyle = COLORS.taxiText;
      }
      ctx.fillStyle = COLORS.label;
      ctx.font = '11px ui-monospace, Menlo, monospace';
      const [lx, ly] = this.toScreen({ x: ap.x + ap.w / 2, y: ap.y + ap.h + 0.03 });
      ctx.fillText('APRON', lx, ly);
    }
  }

  _places() {
    const { ctx } = this;
    ctx.font = '11px ui-monospace, Menlo, monospace';
    ctx.textAlign = 'left';
    for (const [id, site] of Object.entries(SITES)) {
      const [x, y] = this.toScreen(site);
      if (x < -50 || x > this.w + 50 || y < -50 || y > this.h + 50) continue;
      ctx.strokeStyle = COLORS[id];
      ctx.lineWidth = 1.5;
      ctx.beginPath(); // antenna glyph
      ctx.moveTo(x, y);
      ctx.lineTo(x, y - 12);
      ctx.moveTo(x - 5, y - 9);
      ctx.lineTo(x, y - 12);
      ctx.lineTo(x + 5, y - 9);
      ctx.stroke();
      if (this.scale > 60 || id === 'harbor') {
        ctx.fillStyle = COLORS[id];
        ctx.fillText(site.label, x + 8, y - 4);
      }
    }
    const hc = AIRPORT.harborCity;
    const [x, y] = this.toScreen(hc);
    ctx.fillStyle = COLORS.label;
    ctx.fillRect(x - 3, y - 3, 6, 6);
    ctx.fillText('HARBOR CITY', x + 8, y + 14);
  }

  _plane(p, hdg, color, size) {
    const { ctx } = this;
    const [x, y] = this.toScreen(p);
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(hdg * Math.PI / 180);
    ctx.fillStyle = color;
    ctx.beginPath(); // simple high-wing silhouette, nose up (north)
    ctx.moveTo(0, -size);
    ctx.lineTo(size * 0.18, -size * 0.35);
    ctx.lineTo(size, -size * 0.25);
    ctx.lineTo(size, -size * 0.05);
    ctx.lineTo(size * 0.15, -size * 0.05);
    ctx.lineTo(size * 0.1, size * 0.6);
    ctx.lineTo(size * 0.45, size * 0.75);
    ctx.lineTo(size * 0.45, size * 0.9);
    ctx.lineTo(-size * 0.45, size * 0.9);
    ctx.lineTo(-size * 0.45, size * 0.75);
    ctx.lineTo(-size * 0.1, size * 0.6);
    ctx.lineTo(-size * 0.15, -size * 0.05);
    ctx.lineTo(-size, -size * 0.05);
    ctx.lineTo(-size, -size * 0.25);
    ctx.lineTo(-size * 0.18, -size * 0.35);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
    return [x, y];
  }

  _traffic() {
    const { ctx } = this;
    ctx.font = '11px ui-monospace, Menlo, monospace';
    ctx.textAlign = 'left';
    for (const a of this.world.traffic) {
      const hdg = a.phase === 'vacated' ? 0 : 270;
      const [x, y] = this._plane(a, hdg, COLORS.traffic, 9);
      ctx.fillStyle = COLORS.label;
      ctx.fillText(a.cs, x + 12, y - 2);
      if (a.alt > 50) ctx.fillText(`${Math.round(a.alt / 100).toString().padStart(3, '0')}`, x + 12, y + 11);
    }
  }

  _me() {
    const { ctx } = this;
    const ac = this.world.ac;
    ctx.fillStyle = 'rgba(255,181,71,.45)';
    for (const p of this.world.trail) {
      const [x, y] = this.toScreen(p);
      ctx.fillRect(x - 1, y - 1, 2, 2);
    }
    const [x, y] = this._plane(ac, ac.hdg, COLORS.me, 13);
    ctx.fillStyle = COLORS.me;
    ctx.font = '600 12px ui-monospace, Menlo, monospace';
    ctx.textAlign = 'left';
    ctx.fillText(this.world.callsign, x + 16, y - 4);
  }

  _scaleBar() {
    const { ctx } = this;
    const steps = [0.1, 0.25, 0.5, 1, 2, 5, 10, 20, 50, 100];
    const nm = steps.find(s => s * this.scale > 70) || 100;
    const px = nm * this.scale;
    const x = this.w - px - 20;
    const y = this.h - 20;
    ctx.strokeStyle = COLORS.label;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(x, y - 5);
    ctx.lineTo(x, y);
    ctx.lineTo(x + px, y);
    ctx.lineTo(x + px, y - 5);
    ctx.stroke();
    ctx.fillStyle = COLORS.label;
    ctx.font = '11px ui-monospace, Menlo, monospace';
    ctx.textAlign = 'center';
    ctx.fillText(`${nm} nm`, x + px / 2, y - 7);
  }
}
