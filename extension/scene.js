import Clutter from 'gi://Clutter';
import St from 'gi://St';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import {COL_W} from './sim.js';

const LIGHT_INTERVAL_S = 0.36;
const TRUCK_SPEED = 115;
const TRUCK_COOLDOWN_S = 12;
const TRUCK_HIGH_AVG_RATIO = 0.55;
const TRUCK_HIGH_MAX_RATIO = 0.85;
const SNOWBALL_CAP = 12;
const SNOWBALL_GRAVITY = 780;
const SMOKE_COUNT = 5;
const BUILT_SNOWMAN_CAP = 6;
const SNOWMAN_MERGE_RADIUS = 44;

const LIGHT_PALETTE = [
    [1.0, 0.84, 0.28], // warm gold
    [1.0, 0.26, 0.26], // festive red
    [0.28, 0.92, 0.44], // emerald green
    [0.34, 0.72, 1.0], // ice blue
];

const HOUSE_W = 160;
const HOUSE_H = 136;
const TREE_W = 104;
const TREE_H = 148;
const SNOWMAN_W = 74;
const SNOWMAN_H = 100;
const TRUCK_W = 126;
const TRUCK_H = 62;

function clearCanvas(cr) {
    cr.setOperator(0);
    cr.paint();
    cr.setOperator(2);
}

function drawRect(cr, x, y, w, h, rgba) {
    cr.newPath();
    cr.moveTo(x, y);
    cr.lineTo(x + w, y);
    cr.lineTo(x + w, y + h);
    cr.lineTo(x, y + h);
    cr.closePath();
    cr.setSourceRGBA(...rgba);
    cr.fill();
}

function drawCircle(cr, cx, cy, r, rgba) {
    cr.newPath();
    cr.arc(cx, cy, r, 0, Math.PI * 2);
    cr.closePath();
    cr.setSourceRGBA(...rgba);
    cr.fill();
}

function drawPoly(cr, pts, rgba) {
    cr.newPath();
    cr.moveTo(pts[0][0], pts[0][1]);
    for (let i = 1; i < pts.length; i++)
        cr.lineTo(pts[i][0], pts[i][1]);
    cr.closePath();
    cr.setSourceRGBA(...rgba);
    cr.fill();
}

function strokeLine(cr, x0, y0, x1, y1, width, rgba) {
    cr.newPath();
    cr.moveTo(x0, y0);
    cr.lineTo(x1, y1);
    cr.setLineWidth(width);
    cr.setSourceRGBA(...rgba);
    cr.stroke();
}

function drawStar(cr, cx, cy, outerR, innerR, rgba) {
    const pts = [];
    for (let i = 0; i < 10; i++) {
        const a = -Math.PI / 2 + (i * Math.PI) / 5;
        const r = i % 2 === 0 ? outerR : innerR;
        pts.push([cx + Math.cos(a) * r, cy + Math.sin(a) * r]);
    }
    drawPoly(cr, pts, rgba);
}

function makeLightPointsHouse() {
    const pts = [];
    // Left roof slope (x=14..80, y=58..16)
    for (let i = 0; i < 6; i++) {
        const t = i / 5;
        pts.push([18 + t * 58, 60 - t * 40]);
    }
    // Right roof slope (x=80..146, y=16..58)
    for (let i = 1; i < 6; i++) {
        const t = i / 5;
        pts.push([80 + t * 62, 20 + t * 40]);
    }
    // Horizontal eaves garland
    for (let i = 0; i < 9; i++) {
        const x = 22 + i * 14.5;
        const sag = Math.sin((i / 8) * Math.PI) * 3;
        pts.push([x, 63 + sag]);
    }
    return pts;
}

function makeLightPointsTree() {
    const pts = [];
    const rows = [
        [36, 68, 52, 54],
        [30, 74, 77, 81],
        [24, 80, 102, 107],
        [18, 86, 126, 131],
    ];
    for (let r = 0; r < rows.length; r++) {
        const [x0, x1, y0, y1] = rows[r];
        const count = 3 + r;
        for (let i = 0; i < count; i++) {
            const t = count === 1 ? 0.5 : i / (count - 1);
            pts.push([x0 + (x1 - x0) * t, y0 + (y1 - y0) * t]);
        }
    }
    return pts;
}

const HOUSE_LIGHTS = makeLightPointsHouse();
const TREE_LIGHTS = makeLightPointsTree();

export class WinterScene {
    constructor(sim) {
        this._sim = sim;
        this._root = null;
        this._propLayer = null;
        this._fxLayer = null;
        this._house = null;
        this._houseLights = null;
        this._tree = null;
        this._treeLights = null;
        this._snowman = null;
        this._smoke = [];
        this._smokeState = [];
        this._truck = null;
        this._truckBeacon = null;
        this._truckActive = false;
        this._truckX = 0;
        this._truckDir = 1;
        this._truckNextDir = 1;
        this._truckY = 0;
        this._truckPhase = 0;
        this._truckCooldown = 0;
        this._truckCheckT = 0;
        this._truckMon = null;
        this._snowballs = [];
        this._builtSnowmen = [];
        this._lightAt = -1;
        this._lightPhase = 0;
        this._enabled = false;
        this._cfg = {};
        this._mon = null;
        this._housePos = null;
        this._staticDirty = true;
    }

    attach(parent, belowSibling = null) {
        this._root = new Clutter.Actor({name: 'seasons-winter-scene', reactive: false});
        this._propLayer = new Clutter.Actor({reactive: false});
        this._fxLayer = new Clutter.Actor({reactive: false});
        this._root.add_child(this._propLayer);
        this._root.add_child(this._fxLayer);
        parent.add_child(this._root);
        if (belowSibling)
            parent.set_child_below_sibling(this._root, belowSibling);

        this._house = new St.DrawingArea({reactive: false, width: HOUSE_W, height: HOUSE_H});
        this._house.connect('repaint', a => this._paintHouse(a));
        this._houseLights = new St.DrawingArea({reactive: false, width: HOUSE_W, height: HOUSE_H});
        this._houseLights.connect('repaint', a => this._paintHouseLights(a));
        this._propLayer.add_child(this._house);
        this._propLayer.add_child(this._houseLights);

        this._tree = new St.DrawingArea({reactive: false, width: TREE_W, height: TREE_H});
        this._tree.connect('repaint', a => this._paintTree(a));
        this._treeLights = new St.DrawingArea({reactive: false, width: TREE_W, height: TREE_H});
        this._treeLights.connect('repaint', a => this._paintTreeLights(a));
        this._propLayer.add_child(this._tree);
        this._propLayer.add_child(this._treeLights);

        this._snowman = new St.DrawingArea({reactive: false, width: SNOWMAN_W, height: SNOWMAN_H});
        this._snowman.connect('repaint', a => this._paintSnowman(a));
        this._propLayer.add_child(this._snowman);

        for (let i = 0; i < SMOKE_COUNT; i++) {
            const puff = new St.Widget({
                reactive: false, width: 10, height: 10,
                style: 'background-color: rgba(235, 240, 248, 0.55); border-radius: 10px;',
            });
            puff.hide();
            this._fxLayer.add_child(puff);
            this._smoke.push(puff);
            this._smokeState.push({
                x: 0, y: 0, age: (i / SMOKE_COUNT) * 3.6, life: 3.6,
                drift: (i % 2 === 0 ? 1 : -1) * (4 + i * 1.2),
            });
        }

        this._truck = new St.DrawingArea({reactive: false, width: TRUCK_W, height: TRUCK_H});
        this._truck.set_pivot_point(0.5, 0.5);
        this._truck.connect('repaint', a => this._paintTruck(a));
        this._truck.hide();
        this._fxLayer.add_child(this._truck);

        this._truckBeacon = new St.Widget({
            reactive: false, width: 10, height: 10,
            style: 'background-color: rgba(255, 190, 40, 0.92); border-radius: 10px;',
        });
        this._truckBeacon.hide();
        this._fxLayer.add_child(this._truckBeacon);

        this._staticDirty = true;
    }

    destroy() {
        for (const sb of this._snowballs) sb.actor?.destroy();
        this._snowballs = [];
        for (const bm of this._builtSnowmen) bm.actor?.destroy();
        this._builtSnowmen = [];
        this._root?.destroy();
        this._root = null;
        this._propLayer = null;
        this._fxLayer = null;
        this._house = null;
        this._houseLights = null;
        this._tree = null;
        this._treeLights = null;
        this._snowman = null;
        this._smoke = [];
        this._smokeState = [];
        this._truck = null;
        this._truckBeacon = null;
        this._truckActive = false;
    }

    clear() {
        this._clearSnowballs();
        for (const bm of this._builtSnowmen) bm.actor?.destroy();
        this._builtSnowmen = [];
    }

    get busy() {
        if (!this._enabled) return false;
        return this._truckActive || this._snowballs.length > 0;
    }

    configure(cfg) {
        this._cfg = cfg;
        const active = !!(cfg.enabled && cfg.season === 'winter');
        if (active !== this._enabled) {
            this._enabled = active;
            if (!active) {
                this._stopTruck();
                this._clearSnowballs();
                for (const bm of this._builtSnowmen) bm.actor?.hide();
                for (const p of this._smoke) p.hide();
            } else {
                for (const bm of this._builtSnowmen) bm.actor?.show();
            }
        }
        if (!this._root) return;
        const showScene = active && !!cfg.winterScene;
        this._root.visible = active;
        this._house.visible = showScene && !!cfg.winterHouse;
        this._houseLights.visible = showScene && !!cfg.winterHouse && !!cfg.winterLights;
        this._tree.visible = showScene && !!cfg.winterTree;
        this._treeLights.visible = showScene && !!cfg.winterTree && !!cfg.winterLights;
        this._snowman.visible = showScene && !!cfg.winterSnowman;
        if (!this._house.visible) {
            for (const p of this._smoke) p.hide();
        }
        if (this._staticDirty && showScene) {
            this._house.queue_repaint();
            this._tree.queue_repaint();
            this._snowman.queue_repaint();
            this._houseLights.queue_repaint();
            this._treeLights.queue_repaint();
            this._staticDirty = false;
        }
    }

    resize() {
        const mons = Main.layoutManager.monitors;
        const mon = mons?.[0] ?? {x: 0, y: 0, width: this._sim.W, height: this._sim.H};
        this._mon = mon;
        if (!this._root) return;
        const bottom = mon.y + mon.height;
        const hx = mon.x + Math.round(Math.min(Math.max(24, mon.width * 0.06), mon.width - HOUSE_W - TREE_W - 60));
        const hy = bottom - HOUSE_H + 2;
        this._housePos = {x: hx, y: hy};
        this._house.set_position(hx, hy);
        this._houseLights.set_position(hx, hy);

        const tx = hx + HOUSE_W + 14;
        const ty = bottom - TREE_H + 2;
        this._tree.set_position(tx, ty);
        this._treeLights.set_position(tx, ty);

        const sx = mon.x + Math.round(Math.max(tx + TREE_W + 24, mon.width - Math.max(96, mon.width * 0.14)));
        const sy = bottom - SNOWMAN_H + 2;
        this._snowman.set_position(Math.min(mon.x + mon.width - SNOWMAN_W - 12, sx), sy);

        this._staticDirty = true;
    }

    _clearSnowballs() {
        for (const sb of this._snowballs) sb.actor?.destroy();
        this._snowballs = [];
    }

    _stopTruck() {
        this._truckActive = false;
        this._truckCooldown = TRUCK_COOLDOWN_S;
        this._truck?.hide();
        this._truckBeacon?.hide();
    }

    _groundSnowIsHigh() {
        const gnd = this._sim.piles.get('ground:0');
        if (!gnd || gnd.n === 0) return false;
        const cap = Math.max(4, gnd.cap);
        let sum = 0;
        let maxH = gnd.maxH;
        for (let i = 0; i < gnd.n; i++) {
            const h = gnd.cols[i];
            sum += h;
            if (h > maxH) maxH = h;
        }
        const avgH = sum / gnd.n;
        return avgH >= cap * TRUCK_HIGH_AVG_RATIO || maxH >= cap * TRUCK_HIGH_MAX_RATIO;
    }

    launchTruck(fromRight = null) {
        if (!this._root || !this._enabled) return false;
        if (!this._mon) this.resize();
        const m = this._mon;
        if (!m) return false;
        const dir = fromRight === null ? this._truckNextDir : (fromRight ? -1 : 1);
        this._truckDir = dir;
        this._truckNextDir = -dir;
        this._truckMon = m;
        this._truckX = dir > 0 ? m.x - TRUCK_W - 12 : m.x + m.width + 12;
        this._truckY = m.y + m.height - TRUCK_H + 4;
        this._truckPhase = 0;
        this._truckActive = true;
        this._truckCooldown = 0;
        this._truck.set_scale(dir, 1);
        this._truck.set_position(Math.round(this._truckX), Math.round(this._truckY));
        this._truck.show();
        this._truck.queue_repaint();
        this._truckBeacon.show();
        return true;
    }

    throwSnowball(ptr = null) {
        if (!this._root || !this._enabled) return false;
        if (this._snowballs.length >= SNOWBALL_CAP) {
            const old = this._snowballs.shift();
            old?.actor?.destroy();
        }
        const m = this._mon ?? {x: 0, y: 0, width: this._sim.W, height: this._sim.H};
        const r = this._sim.rand;
        const hasPtr = ptr && Number.isFinite(ptr.x) && Number.isFinite(ptr.y);
        const targetX = hasPtr ? Math.max(m.x + 36, Math.min(m.x + m.width - 36, ptr.x)) : m.x + m.width * (0.25 + r() * 0.5);
        // Drop/toss the snowball right toward the cursor X (or active snowman spot) so 3 snowballs build a snowman
        const sx = hasPtr ? targetX : m.x + m.width * (r() < 0.5 ? 0.2 : 0.8);
        const sy = hasPtr ? Math.min(ptr.y, m.y + m.height - 60) : m.y + m.height * 0.55;
        const vx = hasPtr ? (r() - 0.5) * 40 : (targetX - sx) * 0.9;
        const vy = -(180 + r() * 140);
        const sz = 14 + Math.round(r() * 4);
        const actor = new St.Widget({
            reactive: false, width: sz, height: sz,
            style: `background-color: rgba(248, 251, 255, 0.98); border-radius: ${sz}px;`,
        });
        actor.set_translation(sx - sz / 2, sy - sz / 2, 0);
        this._fxLayer.add_child(actor);
        this._snowballs.push({actor, x: sx, y: sy, vx, vy, sz, life: 0});
        return true;
    }

    _stackSnowballAt(x) {
        const m = this._mon ?? {x: 0, y: 0, width: this._sim.W, height: this._sim.H};
        const bottom = m.y + m.height;
        const clampedX = Math.max(m.x + SNOWMAN_W / 2, Math.min(m.x + m.width - SNOWMAN_W / 2, x));

        // Find an existing unfinished snowman nearby to stack the next snowball on top
        let target = this._builtSnowmen.find(bm => bm.stage < 3 && Math.abs(bm.x - clampedX) <= SNOWMAN_MERGE_RADIUS);
        if (target) {
            target.stage++;
            target.actor.queue_repaint();
            return target;
        }

        // Otherwise start a new snowman base ball (cap total built snowmen)
        if (this._builtSnowmen.length >= BUILT_SNOWMAN_CAP) {
            const oldest = this._builtSnowmen.shift();
            oldest?.actor?.destroy();
        }
        const actor = new St.DrawingArea({reactive: false, width: SNOWMAN_W, height: SNOWMAN_H});
        const bm = {actor, x: clampedX, y: bottom - SNOWMAN_H + 2, stage: 1};
        actor.connect('repaint', a => this._paintSnowman(a, bm.stage));
        actor.set_position(Math.round(bm.x - SNOWMAN_W / 2), Math.round(bm.y));
        this._propLayer.add_child(actor);
        actor.queue_repaint();
        this._builtSnowmen.push(bm);
        return bm;
    }

    step(dt, now, ptr) {
        if (!this._root || !this._enabled) return;
        const c = this._cfg;

        if (this._staticDirty && c.winterScene) {
            this._house.queue_repaint();
            this._tree.queue_repaint();
            this._snowman.queue_repaint();
            this._houseLights.queue_repaint();
            this._treeLights.queue_repaint();
            this._staticDirty = false;
        }

        // Twinkling lights at ~2.8 Hz
        if (c.winterScene && c.winterLights && (this._lightAt < 0 || now - this._lightAt >= LIGHT_INTERVAL_S)) {
            this._lightAt = now;
            this._lightPhase = (this._lightPhase + 1) % 4;
            if (this._houseLights.visible) this._houseLights.queue_repaint();
            if (this._treeLights.visible) this._treeLights.queue_repaint();
        }

        // Cozy chimney smoke puffs
        if (c.winterScene && c.winterHouse && this._housePos)
            this._stepSmoke(dt);

        // Automatically send the snow cleaner truck whenever ground snow is high
        if (c.winterTruckAuto && !this._truckActive) {
            if (this._truckCooldown > 0) {
                this._truckCooldown = Math.max(0, this._truckCooldown - dt);
            } else {
                this._truckCheckT += dt;
                if (this._truckCheckT >= 0.75) {
                    this._truckCheckT = 0;
                    if (this._groundSnowIsHigh())
                        this.launchTruck();
                }
            }
        }

        if (this._truckActive)
            this._stepTruck(dt);

        if (this._snowballs.length > 0)
            this._stepSnowballs(dt, ptr);
    }

    _stepSmoke(dt) {
        const cx = this._housePos.x + 123;
        const cy = this._housePos.y + 18;
        const wind = this._sim.wind * 0.25;
        for (let i = 0; i < this._smoke.length; i++) {
            const st = this._smokeState[i];
            const actor = this._smoke[i];
            st.age += dt;
            if (st.age >= st.life) {
                st.age -= st.life;
                st.x = 0;
                st.y = 0;
            }
            const t = st.age / st.life;
            st.x += (wind + st.drift * 0.3) * dt;
            st.y -= (14 + t * 8) * dt;
            const scale = 0.7 + t * 1.45;
            actor.set_scale(scale, scale);
            actor.opacity = Math.round(255 * 0.55 * (1 - t) * Math.min(1, t * 4));
            actor.set_translation(cx + st.x - 5, cy + st.y - 5, 0);
            if (!actor.visible) actor.show();
        }
    }

    _stepTruck(dt) {
        const m = this._truckMon;
        if (!m) {
            this._stopTruck();
            return;
        }
        this._truckX += this._truckDir * TRUCK_SPEED * dt;
        this._truckPhase += dt;
        this._truck.set_position(Math.round(this._truckX), Math.round(this._truckY));

        // Flashing amber beacon on cab roof
        const beaconOn = Math.sin(this._truckPhase * 12) > 0;
        this._truckBeacon.opacity = beaconOn ? 235 : 65;
        const bx = this._truckDir > 0 ? this._truckX + 86 : this._truckX + TRUCK_W - 96;
        this._truckBeacon.set_translation(Math.round(bx), Math.round(this._truckY + 3), 0);

        // Plow snow directly in front of the blade
        const bladeX = this._truckDir > 0 ? this._truckX + TRUCK_W - 6 : this._truckX + 6;
        this._plowGround(bladeX, this._truckDir);

        const done = this._truckDir > 0
            ? this._truckX > m.x + m.width + 24
            : this._truckX < m.x - TRUCK_W - 24;
        if (done)
            this._stopTruck();
    }

    _plowGround(bladeX, dir) {
        const gnd = this._sim.piles.get('ground:0');
        if (!gnd || gnd.maxH < 0.25) return;
        const r = this._sim.rand;
        const span = 18;
        const i0 = Math.max(0, Math.floor((Math.min(bladeX, bladeX + dir * span) - gnd.x0) / COL_W));
        const i1 = Math.min(gnd.n - 1, Math.floor((Math.max(bladeX, bladeX + dir * span) - gnd.x0) / COL_W));
        let cleared = 0;
        for (let i = i0; i <= i1; i++) {
            const h = gnd.cols[i];
            if (h <= 0.15) continue;
            cleared += h * COL_W;
            gnd.cols[i] = Math.min(h, 0.35);
        }
        if (cleared <= 0) return;
        let mx = 0;
        for (let i = 0; i < gnd.n; i++) if (gnd.cols[i] > mx) mx = gnd.cols[i];
        gnd.maxH = mx;
        gnd.dirty = true;
        gnd.activeT = 0.5;
        const spray = Math.min(5, Math.ceil(cleared / 14));
        for (let k = 0; k < spray; k++) {
            this._sim._spawnPart(
                bladeX + dir * (2 + r() * 8),
                gnd.y - 4 - r() * 6,
                dir * (65 + r() * 110),
                -(90 + r() * 140),
                Math.min(4, cleared / spray),
                1
            );
        }
    }

    _stepSnowballs(dt) {
        const sim = this._sim;
        const r = sim.rand;
        const W = sim.W, H = sim.H;
        const keep = [];
        for (const sb of this._snowballs) {
            const y0 = sb.y;
            sb.vy += SNOWBALL_GRAVITY * dt;
            sb.x += sb.vx * dt;
            sb.y += sb.vy * dt;
            sb.life += dt;

            let burst = false;
            if (sim.pileList.length > 0) {
                const hit = sim._land(sb.x, y0, sb.y);
                if (hit) {
                    sim._burst(sb.x, sb.y, sb.sz * 2.0);
                    if (sim.cfg.accumulate)
                        sim._deposit(hit, sb.x, sb.sz * 2.4);
                    if (hit.kind === 'ground')
                        this._stackSnowballAt(sb.x);
                    burst = true;
                }
            }
            if (!burst && (sb.y > H + 16 || sb.x < -32 || sb.x > W + 32 || sb.life > 5)) {
                if (sb.y >= H - 12) {
                    const gnd = sim.piles.get('ground:0');
                    if (gnd && sim.cfg.accumulate) {
                        sim._burst(sb.x, gnd.y - 2, sb.sz * 1.8);
                        sim._deposit(gnd, sb.x, sb.sz * 2.2);
                    }
                    this._stackSnowballAt(sb.x);
                }
                burst = true;
            }
            if (burst) {
                sb.actor.destroy();
            } else {
                sb.actor.set_translation(sb.x - sb.sz / 2, sb.y - sb.sz / 2, 0);
                // Small trailing snow flake puff
                if (r() < dt * 8)
                    sim._spawnPart(sb.x, sb.y, -sb.vx * 0.08, -10, 0, 1);
                keep.push(sb);
            }
        }
        this._snowballs = keep;
    }

    _paintHouse(area) {
        const cr = area.get_context();
        try {
            clearCanvas(cr);
            // Chimney behind roof
            drawRect(cr, 114, 22, 18, 30, [0.46, 0.22, 0.18, 1]);
            drawRect(cr, 111, 20, 24, 6, [0.38, 0.17, 0.14, 1]);
            drawRect(cr, 110, 16, 26, 6, [0.95, 0.98, 1.0, 0.98]);

            // Main cottage walls (warm cozy cream/cedar red)
            drawRect(cr, 26, 62, 108, 72, [0.58, 0.20, 0.17, 1]);
            // Subtle darker timber plank stripes
            for (let y = 74; y < 132; y += 12)
                strokeLine(cr, 26, y, 134, y, 1, [0.40, 0.12, 0.10, 0.45]);
            // Trim pillars
            drawRect(cr, 26, 62, 5, 72, [0.90, 0.88, 0.82, 0.95]);
            drawRect(cr, 129, 62, 5, 72, [0.90, 0.88, 0.82, 0.95]);

            // Steep triangular gable roof
            drawPoly(cr, [[12, 66], [80, 14], [148, 66]], [0.27, 0.20, 0.17, 1]);
            // Fluffy snow blanket on roof
            drawPoly(cr, [[10, 65], [80, 11], [150, 65], [140, 68], [80, 23], [20, 68]], [0.96, 0.985, 1.0, 0.98]);
            // Snow eaves trim
            strokeLine(cr, 14, 65, 80, 14, 3, [0.82, 0.90, 0.98, 0.65]);
            strokeLine(cr, 80, 14, 146, 65, 3, [0.82, 0.90, 0.98, 0.65]);

            // Tiny icicles along eaves
            for (let x = 22; x <= 138; x += 16) {
                const len = 5 + ((x * 7) % 6);
                drawPoly(cr, [[x - 2, 65], [x + 2, 65], [x, 65 + len]], [0.80, 0.92, 1.0, 0.85]);
            }

            // Wooden door + wreath
            drawRect(cr, 68, 92, 24, 42, [0.34, 0.20, 0.12, 1]);
            strokeLine(cr, 68, 92, 92, 92, 2, [0.92, 0.90, 0.86, 0.95]);
            drawCircle(cr, 87, 114, 2.2, [0.95, 0.80, 0.25, 1]); // doorknob
            // Wreath
            drawCircle(cr, 80, 104, 6.5, [0.12, 0.46, 0.20, 1]);
            drawCircle(cr, 80, 104, 3.0, [0.34, 0.20, 0.12, 1]);
            drawCircle(cr, 80, 110, 2.0, [0.92, 0.18, 0.18, 1]);

            // Warm glowing windows (left & right)
            for (const wx of [38, 100]) {
                // Soft warm glow halo
                drawCircle(cr, wx + 11, 95, 18, [1.0, 0.82, 0.32, 0.22]);
                // Window frame
                drawRect(cr, wx - 2, 82, 26, 26, [0.92, 0.92, 0.88, 1]);
                // Warm lit panes
                drawRect(cr, wx, 84, 22, 22, [1.0, 0.82, 0.34, 0.98]);
                strokeLine(cr, wx + 11, 84, wx + 11, 106, 2, [0.46, 0.28, 0.16, 0.95]);
                strokeLine(cr, wx, 95, wx + 22, 95, 2, [0.46, 0.28, 0.16, 0.95]);
                // Snow sill
                drawRect(cr, wx - 3, 107, 28, 4, [0.96, 0.985, 1.0, 0.95]);
            }

            // Attic round window
            drawCircle(cr, 80, 44, 11, [1.0, 0.82, 0.34, 0.20]);
            drawCircle(cr, 80, 44, 8, [0.92, 0.92, 0.88, 1]);
            drawCircle(cr, 80, 44, 6, [1.0, 0.82, 0.34, 0.98]);

            // Ground snow bank at house base
            drawRect(cr, 18, 128, 124, 8, [0.96, 0.985, 1.0, 0.95]);
        } finally {
            cr.$dispose();
        }
    }

    _paintHouseLights(area) {
        const cr = area.get_context();
        try {
            clearCanvas(cr);
            for (let i = 0; i < HOUSE_LIGHTS.length; i++) {
                const [x, y] = HOUSE_LIGHTS[i];
                const [r, g, b] = LIGHT_PALETTE[i % LIGHT_PALETTE.length];
                const on = (i + this._lightPhase) % 2 === 0;
                if (on)
                    drawCircle(cr, x, y, 6.2, [r, g, b, 0.32]);
                drawCircle(cr, x, y, on ? 2.8 : 2.0, [r, g, b, on ? 1.0 : 0.45]);
            }
        } finally {
            cr.$dispose();
        }
    }

    _paintTree(area) {
        const cr = area.get_context();
        try {
            clearCanvas(cr);
            // Trunk
            drawRect(cr, 44, 124, 16, 22, [0.36, 0.22, 0.12, 1]);
            // Layered evergreen tiers (bottom to top)
            const tiers = [
                [[10, 128], [52, 86], [94, 128]],
                [[18, 104], [52, 62], [86, 104]],
                [[26, 80], [52, 42], [78, 80]],
                [[34, 56], [52, 22], [70, 56]],
            ];
            for (let i = 0; i < tiers.length; i++) {
                const pts = tiers[i];
                drawPoly(cr, pts, [0.09, 0.36 + i * 0.03, 0.17, 1]);
                // Subtle snow dusting on outer tips
                const [l, top, r] = pts;
                drawPoly(cr, [
                    [l[0], l[1]],
                    [l[0] + 10, l[1] - 10],
                    [l[0] + 12, l[1] - 2],
                ], [0.95, 0.98, 1.0, 0.85]);
                drawPoly(cr, [
                    [r[0], r[1]],
                    [r[0] - 10, r[1] - 10],
                    [r[0] - 12, r[1] - 2],
                ], [0.95, 0.98, 1.0, 0.85]);
                // Subtle highlight ridge
                strokeLine(cr, top[0], top[1] + 2, l[0] + 3, l[1] - 1, 1.5, [0.22, 0.56, 0.30, 0.5]);
            }
            // Gold garlands
            strokeLine(cr, 38, 52, 66, 56, 1.5, [0.96, 0.82, 0.34, 0.85]);
            strokeLine(cr, 30, 76, 74, 82, 1.6, [0.96, 0.82, 0.34, 0.85]);
            strokeLine(cr, 22, 102, 82, 108, 1.8, [0.96, 0.82, 0.34, 0.85]);
            // Ornaments
            const ornaments = [
                [46, 62, [0.92, 0.20, 0.22, 1]],
                [60, 66, [0.26, 0.66, 0.98, 1]],
                [39, 90, [0.98, 0.78, 0.22, 1]],
                [62, 92, [0.92, 0.20, 0.22, 1]],
                [32, 118, [0.88, 0.32, 0.72, 1]],
                [53, 116, [0.26, 0.66, 0.98, 1]],
                [72, 118, [0.98, 0.78, 0.22, 1]],
            ];
            for (const [ox, oy, col] of ornaments)
                drawCircle(cr, ox, oy, 3.0, col);
            // Snow base
            drawRect(cr, 24, 140, 56, 8, [0.96, 0.985, 1.0, 0.95]);
        } finally {
            cr.$dispose();
        }
    }

    _paintTreeLights(area) {
        const cr = area.get_context();
        try {
            clearCanvas(cr);
            // Glowing star topper
            const starPulse = this._lightPhase % 2 === 0;
            drawCircle(cr, 52, 18, starPulse ? 14 : 11, [1.0, 0.90, 0.36, starPulse ? 0.34 : 0.22]);
            drawStar(cr, 52, 18, 9.5, 4.2, [1.0, 0.90, 0.32, 1]);
            // Twinkling fairy lights
            for (let i = 0; i < TREE_LIGHTS.length; i++) {
                const [x, y] = TREE_LIGHTS[i];
                const [r, g, b] = LIGHT_PALETTE[i % LIGHT_PALETTE.length];
                const on = (i + this._lightPhase) % 2 === 0;
                if (on)
                    drawCircle(cr, x, y, 5.6, [r, g, b, 0.34]);
                drawCircle(cr, x, y, on ? 2.6 : 1.8, [r, g, b, on ? 1.0 : 0.4]);
            }
        } finally {
            cr.$dispose();
        }
    }

    _paintSnowman(area, stage = 3) {
        const cr = area.get_context();
        try {
            clearCanvas(cr);
            // Stage 1+: base snowball
            drawCircle(cr, 37, 79, 20, [0.76, 0.84, 0.94, 0.95]);
            drawCircle(cr, 36, 78, 18.5, [0.97, 0.985, 1.0, 1]);

            if (stage < 2) return;
            // Stage 2+: twig arms + torso snowball + lower buttons
            strokeLine(cr, 22, 54, 6, 40, 2.5, [0.38, 0.24, 0.14, 1]);
            strokeLine(cr, 11, 45, 7, 36, 1.6, [0.38, 0.24, 0.14, 1]);
            strokeLine(cr, 52, 54, 68, 40, 2.5, [0.38, 0.24, 0.14, 1]);
            strokeLine(cr, 63, 45, 67, 36, 1.6, [0.38, 0.24, 0.14, 1]);
            drawCircle(cr, 37, 54, 14, [0.76, 0.84, 0.94, 0.95]);
            drawCircle(cr, 36, 53, 12.8, [0.97, 0.985, 1.0, 1]);
            for (const by of [53, 62, 72])
                drawCircle(cr, 36, by, 2.0, [0.14, 0.15, 0.18, 1]);

            if (stage < 3) return;
            // Stage 3: head, scarf, top hat, carrot nose, eyes & smile
            drawCircle(cr, 37, 34, 10.5, [0.76, 0.84, 0.94, 0.95]);
            drawCircle(cr, 36, 33, 9.5, [0.97, 0.985, 1.0, 1]);

            // Red knitted scarf + trailing tail
            drawRect(cr, 25, 41, 23, 6, [0.86, 0.16, 0.18, 1]);
            drawRect(cr, 40, 46, 6, 14, [0.78, 0.12, 0.14, 1]);
            strokeLine(cr, 40, 56, 46, 56, 1.5, [0.96, 0.84, 0.30, 0.9]);

            // Top hat with red band + snow dust
            drawRect(cr, 24, 22, 26, 4, [0.14, 0.15, 0.18, 1]);
            drawRect(cr, 28, 7, 18, 16, [0.14, 0.15, 0.18, 1]);
            drawRect(cr, 28, 19, 18, 3.5, [0.86, 0.16, 0.18, 1]);
            drawRect(cr, 27, 5, 20, 4, [0.96, 0.985, 1.0, 0.96]);

            // Face: eyes, carrot nose, coal smile
            drawCircle(cr, 32, 31, 1.6, [0.12, 0.13, 0.16, 1]);
            drawCircle(cr, 40, 31, 1.6, [0.12, 0.13, 0.16, 1]);
            drawPoly(cr, [[36, 33], [36, 36.5], [48, 35]], [0.96, 0.46, 0.10, 1]);
            for (const [mx, my] of [[31, 38], [34, 40], [38, 40], [41, 38]])
                drawCircle(cr, mx, my, 1.1, [0.12, 0.13, 0.16, 1]);
        } finally {
            cr.$dispose();
        }
    }

    _paintTruck(area) {
        const cr = area.get_context();
        try {
            clearCanvas(cr);
            // Soft warm headlight cone ahead of the cab
            drawPoly(cr, [[102, 34], [126, 22], [126, 54], [102, 44]], [1.0, 0.94, 0.62, 0.22]);

            // Snow mound in dump bed
            drawPoly(cr, [[10, 26], [24, 14], [46, 13], [60, 26]], [0.96, 0.985, 1.0, 0.98]);
            // Dump bed
            drawRect(cr, 8, 26, 56, 20, [0.92, 0.56, 0.08, 1]);
            strokeLine(cr, 12, 32, 60, 32, 2, [0.76, 0.42, 0.04, 0.8]);
            strokeLine(cr, 12, 40, 60, 40, 2, [0.76, 0.42, 0.04, 0.8]);

            // Chassis
            drawRect(cr, 10, 44, 92, 6, [0.18, 0.20, 0.24, 1]);

            // Cab
            drawPoly(cr, [[66, 46], [66, 18], [90, 18], [100, 30], [102, 46]], [0.96, 0.68, 0.12, 1]);
            // Cab window
            drawPoly(cr, [[72, 22], [87, 22], [95, 31], [72, 31]], [0.64, 0.84, 0.98, 0.95]);
            // Beacon mount
            drawRect(cr, 78, 13, 8, 5, [0.22, 0.22, 0.26, 1]);
            // Headlight
            drawCircle(cr, 100, 39, 3, [1.0, 0.96, 0.72, 1]);

            // Curved steel snowplow blade
            drawPoly(cr, [[102, 38], [116, 24], [122, 28], [114, 54], [102, 54]], [0.78, 0.82, 0.88, 1]);
            // Hazard stripes on blade
            strokeLine(cr, 109, 35, 117, 30, 3, [0.92, 0.20, 0.16, 0.95]);
            strokeLine(cr, 106, 45, 115, 40, 3, [0.92, 0.20, 0.16, 0.95]);

            // Wheels
            for (const wx of [26, 46, 84]) {
                drawCircle(cr, wx, 50, 10, [0.12, 0.13, 0.16, 1]);
                drawCircle(cr, wx, 50, 5, [0.62, 0.66, 0.72, 1]);
            }
        } finally {
            cr.$dispose();
        }
    }
}
