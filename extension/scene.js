import Clutter from 'gi://Clutter';
import St from 'gi://St';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import {COL_W} from './sim.js';

const LIGHT_INTERVAL_S = 0.65;
const SMOKE_INTERVAL_S = 0.08;
const TRUCK_SPEED = 115;
const TRUCK_COOLDOWN_S = 4;
const TRUCK_HIGH_AVG_RATIO = 0.08;
const TRUCK_HIGH_MAX_RATIO = 0.16;
const TRUCK_PATROL_S = 25;
const SNOWBALL_CAP = 8;
const SNOWBALL_GRAVITY = 680;
const SMOKE_COUNT = 4;
const BUILT_SNOWMAN_CAP = 8;
const SNOWMAN_MERGE_RADIUS = 52;
const ROLL_CHARGE_MIN = 20;
const PLACE_STILL_S = 0.45;
const DROP_STILL_S = 1.8;
const PLACE_PAUSE_SPEED = 22;
const FLICK_THROW_SPEED = 650;

const HOUSE_W = 104;
const HOUSE_H = 92;
const TREE_W = 92;
const TREE_H = 124;
const SNOWMAN_W = 68;
const SNOWMAN_H = 90;
const TRUCK_W = 90;
const TRUCK_H = 40;

const HOUSE_LIGHT_COLS = [
    [1.0, 0.24, 0.24],
    [1.0, 0.85, 0.20],
    [0.25, 0.85, 1.0],
    [0.32, 0.92, 0.45],
];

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

function strokeRect(cr, x, y, w, h, lineW, rgba) {
    cr.newPath();
    cr.moveTo(x, y);
    cr.lineTo(x + w, y);
    cr.lineTo(x + w, y + h);
    cr.lineTo(x, y + h);
    cr.closePath();
    cr.setLineWidth(lineW);
    cr.setSourceRGBA(...rgba);
    cr.stroke();
}

function drawCircle(cr, cx, cy, r, rgba) {
    cr.newPath();
    cr.arc(cx, cy, r, 0, Math.PI * 2);
    cr.closePath();
    cr.setSourceRGBA(...rgba);
    cr.fill();
}

function strokeCircle(cr, cx, cy, r, lineW, rgba) {
    cr.newPath();
    cr.arc(cx, cy, r, 0, Math.PI * 2);
    cr.setLineWidth(lineW);
    cr.setSourceRGBA(...rgba);
    cr.stroke();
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
        this._truckIdleT = 0;
        this._truckMon = null;
        this._heldBall = null;
        this._rollCharge = 0;
        this._snowballs = [];
        this._builtSnowmen = [];
        this._lightAt = -1;
        this._lightPhase = 0;
        this._smokeDt = 0;
        this._enabled = false;
        this._desktopClear = true;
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
        this._snowman.connect('repaint', a => this._paintSnowman(a, {stage: 3, r1: 16, r2: 12, r3: 9}));
        this._propLayer.add_child(this._snowman);

        for (let i = 0; i < SMOKE_COUNT; i++) {
            const puff = new St.Widget({
                reactive: false, width: 9, height: 9,
                style: 'background-color: rgba(230, 238, 250, 0.52); border-radius: 9px;',
            });
            puff.hide();
            this._fxLayer.add_child(puff);
            this._smoke.push(puff);
            this._smokeState.push({
                x: 0, y: 0, age: (i / SMOKE_COUNT) * 3.2, life: 3.2,
                drift: (i % 2 === 0 ? 1 : -1) * (3 + i * 1.1),
            });
        }

        this._truck = new St.DrawingArea({reactive: false, width: TRUCK_W, height: TRUCK_H});
        this._truck.set_pivot_point(0.5, 0.5);
        this._truck.connect('repaint', a => this._paintTruck(a));
        this._truck.hide();
        this._fxLayer.add_child(this._truck);

        this._truckBeacon = new St.Widget({
            reactive: false, width: 8, height: 8,
            style: 'background-color: rgba(255, 195, 30, 0.95); border-radius: 8px;',
        });
        this._truckBeacon.hide();
        this._fxLayer.add_child(this._truckBeacon);

        this._staticDirty = true;
    }

    destroy() {
        this._clearSnowPlay();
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

    _clearSnowPlay() {
        this._heldBall?.area?.destroy();
        this._heldBall = null;
        this._rollCharge = 0;
        for (const sb of this._snowballs) sb.area?.destroy();
        this._snowballs = [];
        for (const bm of this._builtSnowmen) bm.area?.destroy();
        this._builtSnowmen = [];
    }

    clear() {
        this._clearSnowPlay();
    }

    get busy() {
        if (!this._enabled) return false;
        return this._truckActive || this._snowballs.length > 0 || !!this._heldBall;
    }

    setDesktopClear(clear) {
        if (this._desktopClear === !!clear) return;
        this._desktopClear = !!clear;
        this._syncPropVisibility();
    }

    _syncPropVisibility() {
        if (!this._root) return;
        const c = this._cfg;
        const showScene = this._enabled && !!c.winterScene && this._desktopClear;
        this._root.visible = this._enabled;
        this._house.visible = showScene && !!c.winterHouse;
        this._houseLights.visible = showScene && !!c.winterHouse && !!c.winterLights;
        this._tree.visible = showScene && !!c.winterTree;
        this._treeLights.visible = showScene && !!c.winterTree && !!c.winterLights;
        this._snowman.visible = showScene && !!c.winterSnowman;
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

    configure(cfg) {
        this._cfg = cfg;
        const active = !!(cfg.enabled && cfg.season === 'winter');
        if (active !== this._enabled) {
            this._enabled = active;
            if (!active) {
                this._stopTruck();
                this._heldBall?.area?.destroy();
                this._heldBall = null;
                this._rollCharge = 0;
                for (const sb of this._snowballs) sb.area?.destroy();
                this._snowballs = [];
                for (const bm of this._builtSnowmen) bm.area?.hide();
                for (const p of this._smoke) p.hide();
            } else {
                for (const bm of this._builtSnowmen) bm.area?.show();
            }
        }
        this._syncPropVisibility();
    }

    resize() {
        const mons = Main.layoutManager.monitors;
        const mon = mons?.[0] ?? {x: 0, y: 0, width: this._sim.W, height: this._sim.H};
        this._mon = mon;
        if (!this._root) return;
        const bottom = mon.y + mon.height;

        // Festive-overlay style: tree + cabin grouped on the bottom-right corner
        const tx = mon.x + mon.width - TREE_W - 24;
        const ty = bottom - TREE_H + 2;
        this._tree.set_position(tx, ty);
        this._treeLights.set_position(tx, ty);

        const hx = Math.max(mon.x + 12, tx - HOUSE_W - 10);
        const hy = bottom - HOUSE_H + 2;
        this._housePos = {x: hx, y: hy};
        this._house.set_position(hx, hy);
        this._houseLights.set_position(hx, hy);

        // Starter snowman right next to the house side
        const sx = Math.max(mon.x + 12, hx - SNOWMAN_W - 6);
        const sy = bottom - SNOWMAN_H + 2;
        this._snowman.set_position(sx, sy);

        this._staticDirty = true;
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
        this._truckX = dir > 0 ? m.x - TRUCK_W - 10 : m.x + m.width + 10;
        this._truckY = m.y + m.height - TRUCK_H + 2;
        this._truckPhase = 0;
        this._truckActive = true;
        this._truckCooldown = 0;
        this._truckIdleT = 0;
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
            old?.area?.destroy();
        }
        const m = this._mon ?? {x: 0, y: 0, width: this._sim.W, height: this._sim.H};
        const r = this._sim.rand;
        const hasPtr = ptr && Number.isFinite(ptr.x) && Number.isFinite(ptr.y);
        const targetX = hasPtr ? Math.max(m.x + 36, Math.min(m.x + m.width - 36, ptr.x)) : m.x + m.width * (0.25 + r() * 0.5);
        const sx = hasPtr ? targetX : m.x + m.width * (r() < 0.5 ? 0.2 : 0.8);
        const sy = hasPtr ? Math.min(ptr.y, m.y + m.height - 60) : m.y + m.height * 0.55;
        const vx = hasPtr ? (r() - 0.5) * 8 : (targetX - sx) * 0.9;
        const vy = -(180 + r() * 140);
        const radius = 11 + Math.round(r() * 4);
        const area = new St.DrawingArea({reactive: false, width: 44, height: 44});
        const ball = {area, x: sx, y: sy, vx, vy, r: radius, life: 0};
        area.connect('repaint', a => this._paintSnowball(a, ball.r));
        area.set_position(Math.round(sx - 22), Math.round(sy - 22));
        this._fxLayer.add_child(area);
        area.queue_repaint();
        this._snowballs.push(ball);
        return true;
    }

    _placeOnSnowman(x, pile, r = 13) {
        const clampedX = Math.min(pile.x1 - 14, Math.max(pile.x0 + 14, x));
        const target = this._builtSnowmen.find(
            bm => bm.pileKey === pile.key && bm.stage < 3 && Math.abs(bm.x - clampedX) <= SNOWMAN_MERGE_RADIUS
        );
        if (target) {
            target.stage++;
            if (target.stage === 2) target.r2 = Math.max(10, Math.min(13, r * 0.82));
            else if (target.stage === 3) target.r3 = Math.max(7.5, Math.min(10, r * 0.65));
            target.area.queue_repaint();
            return target;
        }
        if (this._builtSnowmen.length >= BUILT_SNOWMAN_CAP) {
            const oldest = this._builtSnowmen.shift();
            oldest?.area?.destroy();
        }
        const r1 = Math.max(13, Math.min(17, r));
        const area = new St.DrawingArea({reactive: false, width: SNOWMAN_W, height: SNOWMAN_H});
        const bm = {
            pileKey: pile.key,
            offsetX: clampedX - pile.x0,
            x: clampedX,
            y: pile.y,
            stage: 1,
            r1,
            r2: 11.5,
            r3: 8.5,
            area,
        };
        area.connect('repaint', a => this._paintSnowman(a, bm));
        this._propLayer.add_child(area);
        area.set_position(Math.round(clampedX - SNOWMAN_W / 2), Math.round(pile.y - SNOWMAN_H + 2));
        area.queue_repaint();
        this._builtSnowmen.push(bm);
        return bm;
    }

    _updateSnowPlay(dt, ptr) {
        if (!this._cfg.cursor || !ptr) return;
        const sp = Math.hypot(ptr.vx, ptr.vy);
        if (!this._heldBall && sp <= 25 && this._rollCharge === 0) return;
        const {scooped, surfacePile} = this._sim.scoopSnowAt(ptr.x, ptr.y, 18);

        if (!this._heldBall) {
            if (scooped > 0 && sp > 20 && sp < 520) {
                this._rollCharge += sp * dt;
                if (this._rollCharge >= ROLL_CHARGE_MIN) {
                    const area = new St.DrawingArea({reactive: false, width: 44, height: 44});
                    const ball = {x: ptr.x, y: ptr.y, r: 6.5, stillT: 0, age: 0, area};
                    area.connect('repaint', a => this._paintSnowball(a, ball.r));
                    this._fxLayer.add_child(area);
                    area.set_position(Math.round(ptr.x - 22), Math.round(ptr.y - 22));
                    area.queue_repaint();
                    this._heldBall = ball;
                    this._rollCharge = 0;
                }
            } else {
                this._rollCharge = Math.max(0, this._rollCharge - dt * 40);
            }

            // Fast swipe through a built snowman knocks it into snow particles
            if (sp > 700) {
                for (let i = this._builtSnowmen.length - 1; i >= 0; i--) {
                    const bm = this._builtSnowmen[i];
                    if (Math.abs(ptr.x - bm.x) < 28 && ptr.y >= bm.y - 78 && ptr.y <= bm.y) {
                        this._sim.splatAt(bm.x, bm.y - 28, 22, 3);
                        bm.area?.destroy();
                        this._builtSnowmen.splice(i, 1);
                    }
                }
            }
        } else {
            const b = this._heldBall;
            b.x = ptr.x;
            b.y = ptr.y;
            b.age = (b.age ?? 0) + dt;
            if (scooped > 0 && sp > 20 && sp < 520) {
                const prevR = b.r;
                b.r = Math.min(18, b.r + scooped * 0.25 + sp * dt * 0.008);
                if (Math.abs(b.r - prevR) > 0.25) b.area.queue_repaint();
            }

            if (sp > FLICK_THROW_SPEED && b.r >= 6.5 && b.age >= 0.18) {
                this._snowballs.push({
                    x: b.x, y: b.y, vx: ptr.vx * 0.55, vy: ptr.vy * 0.55, r: b.r, life: 0, area: b.area,
                });
                this._heldBall = null;
                if (this._snowballs.length > SNOWBALL_CAP) {
                    const old = this._snowballs.shift();
                    old?.area?.destroy();
                }
            } else if (sp < PLACE_PAUSE_SPEED && b.age >= 0.25) {
                b.stillT += dt;
                const nearSnowman = this._builtSnowmen.find(
                    bm => bm.stage < 3 && Math.abs(ptr.x - bm.x) <= SNOWMAN_MERGE_RADIUS &&
                        ptr.y >= bm.y - 110 && ptr.y <= bm.y + 20
                );
                const placePile = surfacePile ?? (nearSnowman ? this._sim.piles.get(nearSnowman.pileKey) : null);
                if (b.stillT >= PLACE_STILL_S && placePile) {
                    this._placeOnSnowman(nearSnowman ? nearSnowman.x : ptr.x, placePile, b.r);
                    b.area?.destroy();
                    this._heldBall = null;
                } else if (b.stillT >= DROP_STILL_S) {
                    // Only drop under gravity if left completely idle in mid-air for ~1.8s
                    this._snowballs.push({
                        x: b.x, y: b.y, vx: 0, vy: 20, r: b.r, life: 0, area: b.area,
                    });
                    this._heldBall = null;
                } else {
                    b.area.set_position(Math.round(b.x - 22), Math.round(b.y - 22));
                }
            } else {
                b.stillT = 0;
                b.area.set_position(Math.round(b.x - 22), Math.round(b.y - 22));
            }
        }
    }

    _syncBuiltSnowmen() {
        for (let i = this._builtSnowmen.length - 1; i >= 0; i--) {
            const bm = this._builtSnowmen[i];
            const p = this._sim.piles.get(bm.pileKey);
            if (!p || (p.hidden && p.kind === 'dock')) {
                this._sim.splatAt(bm.x, bm.y - 28, 18, 2.5);
                bm.area?.destroy();
                this._builtSnowmen.splice(i, 1);
                continue;
            }
            if (p.hidden) {
                bm.area.hide();
                continue;
            }
            bm.x = Math.min(p.x1 - 14, Math.max(p.x0 + 14, p.x0 + bm.offsetX));
            bm.y = p.y;
            bm.area.show();
            bm.area.set_position(Math.round(bm.x - SNOWMAN_W / 2), Math.round(bm.y - SNOWMAN_H + 2));
        }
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

        if (this._desktopClear && c.winterScene && c.winterLights && (this._lightAt < 0 || now - this._lightAt >= LIGHT_INTERVAL_S)) {
            this._lightAt = now;
            this._lightPhase = (this._lightPhase + 1) % 6;
            if (this._houseLights.visible) this._houseLights.queue_repaint();
            if (this._treeLights.visible) this._treeLights.queue_repaint();
        }

        if (this._desktopClear && c.winterScene && c.winterHouse && this._housePos) {
            this._smokeDt += dt;
            if (this._smokeDt >= SMOKE_INTERVAL_S) {
                this._stepSmoke(this._smokeDt);
                this._smokeDt = 0;
            }
        }

        if (c.winterTruckAuto && !this._truckActive) {
            this._truckIdleT += dt;
            if (this._truckCooldown > 0) {
                this._truckCooldown = Math.max(0, this._truckCooldown - dt);
            } else {
                this._truckCheckT += dt;
                if (this._truckCheckT >= 0.5) {
                    this._truckCheckT = 0;
                    if (this._groundSnowIsHigh() || this._truckIdleT >= TRUCK_PATROL_S)
                        this.launchTruck();
                }
            }
        }

        if (this._truckActive)
            this._stepTruck(dt);

        this._updateSnowPlay(dt, ptr);

        if (this._snowballs.length > 0)
            this._stepSnowballs(dt);

        if (this._builtSnowmen.length > 0)
            this._syncBuiltSnowmen();
    }

    _stepSmoke(dt) {
        const cx = this._housePos.x + 76;
        const cy = this._housePos.y + 12;
        const wind = this._sim.wind * 0.22;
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
            st.y -= (13 + t * 7) * dt;
            const scale = 0.65 + t * 1.4;
            actor.set_scale(scale, scale);
            actor.opacity = Math.round(255 * 0.50 * (1 - t) * Math.min(1, t * 4));
            actor.set_translation(cx + st.x - 4.5, cy + st.y - 4.5, 0);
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

        const beaconOn = Math.sin(this._truckPhase * 12) > 0;
        this._truckBeacon.opacity = beaconOn ? 240 : 75;
        const bx = this._truckDir > 0 ? this._truckX + 49 : this._truckX + TRUCK_W - 57;
        this._truckBeacon.set_translation(Math.round(bx), Math.round(this._truckY + 3), 0);

        const bladeX = this._truckDir > 0 ? this._truckX + TRUCK_W - 4 : this._truckX + 4;
        this._plowGround(bladeX, this._truckDir);

        const done = this._truckDir > 0
            ? this._truckX > m.x + m.width + 20
            : this._truckX < m.x - TRUCK_W - 20;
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
            gnd.cols[i] = 0;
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
        const W = sim.W, H = sim.H;
        const keep = [];
        for (const sb of this._snowballs) {
            const y0 = sb.y;
            sb.vy += SNOWBALL_GRAVITY * dt;
            sb.x += sb.vx * dt;
            sb.y += sb.vy * dt;
            sb.life += dt;

            let hitPile = null;
            if (sim.pileList.length > 0 && sb.vy > 0)
                hitPile = sim._land(sb.x, y0, sb.y);

            if (hitPile) {
                sim.splatAt(sb.x, sb.y, Math.round(sb.r * 1.4), 2.5);
                if (sim.cfg.accumulate)
                    sim._deposit(hitPile, sb.x, sb.r * 2.2);
                this._placeOnSnowman(sb.x, hitPile, sb.r);
                sb.area?.destroy();
            } else if (sb.y > H + 16 || sb.x < -32 || sb.x > W + 32 || sb.life > 5) {
                if (sb.y >= H - 12) {
                    const gnd = sim.piles.get('ground:0');
                    sim.splatAt(sb.x, H - 4, Math.round(sb.r * 1.2), 2.2);
                    if (gnd) {
                        if (sim.cfg.accumulate)
                            sim._deposit(gnd, sb.x, sb.r * 2.0);
                        this._placeOnSnowman(sb.x, gnd, sb.r);
                    }
                }
                sb.area?.destroy();
            } else {
                sb.area?.set_position(Math.round(sb.x - 22), Math.round(sb.y - 22));
                keep.push(sb);
            }
        }
        this._snowballs = keep;
    }

    _paintSnowball(area, r) {
        const cr = area.get_context();
        try {
            clearCanvas(cr);
            drawCircle(cr, 22, 22, r, [0.97, 0.985, 1.0, 0.98]);
            strokeCircle(cr, 22, 22, r, 1, [0.55, 0.68, 0.85, 0.55]);
            drawCircle(cr, 22 - r * 0.3, 22 - r * 0.3, Math.max(1.5, r * 0.25), [1, 1, 1, 0.92]);
        } finally {
            cr.$dispose();
        }
    }

    _paintHouse(area) {
        const cr = area.get_context();
        try {
            clearCanvas(cr);
            // Chimney + snow cap
            drawRect(cr, 70, 14, 12, 26, [0.55, 0.22, 0.18, 1]);
            drawRect(cr, 68, 12, 16, 4, [0.95, 0.97, 1.0, 0.94]);

            // Warm log cabin body
            drawRect(cr, 17, 46, 70, 44, [0.48, 0.28, 0.16, 1]);

            // Warm glowing windows with wooden frames & mullions
            for (const wx of [24, 64]) {
                drawCircle(cr, wx + 8, 63, 13, [1.0, 0.82, 0.34, 0.22]);
                drawRect(cr, wx, 55, 16, 16, [1.0, 0.82, 0.34, 0.96]);
                strokeRect(cr, wx, 55, 16, 16, 1.5, [0.32, 0.18, 0.10, 1]);
                strokeLine(cr, wx + 8, 55, wx + 8, 71, 1.5, [0.32, 0.18, 0.10, 1]);
                strokeLine(cr, wx, 63, wx + 16, 63, 1.5, [0.32, 0.18, 0.10, 1]);
            }

            // Front door + Christmas wreath
            drawRect(cr, 45, 59, 14, 31, [0.34, 0.18, 0.10, 1]);
            strokeCircle(cr, 52, 68, 4.2, 2.2, [0.12, 0.58, 0.24, 1]);
            drawCircle(cr, 52, 72.2, 1.6, [0.92, 0.16, 0.18, 1]);

            // Crimson pitched roof + thick white snow layer
            drawPoly(cr, [[7, 48], [52, 19], [97, 48]], [0.58, 0.16, 0.16, 1]);
            strokeLine(cr, 6, 48, 52, 18, 5, [0.97, 0.985, 1.0, 0.96]);
            strokeLine(cr, 52, 18, 98, 48, 5, [0.97, 0.985, 1.0, 0.96]);
        } finally {
            cr.$dispose();
        }
    }

    _paintHouseLights(area) {
        const cr = area.get_context();
        try {
            clearCanvas(cr);
            for (let i = 0; i < 9; i++) {
                const lx = 13 + i * 9.7;
                const ly = 51;
                const col = HOUSE_LIGHT_COLS[i % HOUSE_LIGHT_COLS.length];
                const bright = ((this._lightPhase + i) % 2) === 0;
                if (bright)
                    drawCircle(cr, lx, ly, 4.5, [col[0], col[1], col[2], 0.28]);
                drawCircle(cr, lx, ly, bright ? 2.4 : 1.7, [col[0], col[1], col[2], bright ? 1.0 : 0.45]);
            }
        } finally {
            cr.$dispose();
        }
    }

    _paintTree(area) {
        const cr = area.get_context();
        try {
            clearCanvas(cr);
            const cx = TREE_W / 2;
            // Trunk
            drawRect(cr, cx - 6, 102, 12, 20, [0.45, 0.27, 0.13, 1]);

            // Three pine tiers + snow-dusted caps (festive-overlay style)
            const tiers = [
                {top: 52, bot: 104, halfW: 37, col: [0.07, 0.36, 0.17]},
                {top: 30, bot: 76, halfW: 30, col: [0.09, 0.45, 0.22]},
                {top: 14, bot: 50, halfW: 22, col: [0.12, 0.54, 0.27]},
            ];
            for (const t of tiers) {
                drawPoly(cr, [[cx, t.top], [cx + t.halfW, t.bot], [cx - t.halfW, t.bot]], [t.col[0], t.col[1], t.col[2], 1]);
                drawPoly(cr, [
                    [cx, t.top],
                    [cx + t.halfW * 0.42, t.top + (t.bot - t.top) * 0.38],
                    [cx, t.top + (t.bot - t.top) * 0.28],
                    [cx - t.halfW * 0.42, t.top + (t.bot - t.top) * 0.38],
                ], [0.96, 0.98, 1.0, 0.88]);
            }

            // Two gift boxes with ribbons under the tree
            const gifts = [
                {x: cx - 26, y: 108, w: 14, h: 14, box: [0.85, 0.16, 0.20, 1], rib: [0.98, 0.84, 0.25, 1]},
                {x: cx + 12, y: 110, w: 13, h: 12, box: [0.18, 0.56, 0.92, 1], rib: [1.0, 1.0, 1.0, 1]},
            ];
            for (const g of gifts) {
                drawRect(cr, g.x, g.y, g.w, g.h, g.box);
                drawRect(cr, g.x + g.w / 2 - 1, g.y, 2, g.h, g.rib);
                drawRect(cr, g.x, g.y + g.h / 2 - 1, g.w, 2, g.rib);
            }
        } finally {
            cr.$dispose();
        }
    }

    _paintTreeLights(area) {
        const cr = area.get_context();
        try {
            clearCanvas(cr);
            const cx = TREE_W / 2;
            const pulse = this._lightPhase % 2 === 0;
            // Golden star on top
            drawCircle(cr, cx, 11, pulse ? 12 : 9.5, [1.0, 0.88, 0.26, pulse ? 0.30 : 0.18]);
            drawStar(cr, cx, 11, 8.8, 3.8, [1.0, 0.85, 0.18, 1]);

            const lights = [
                [cx - 9, 36, [1.0, 0.22, 0.22]],
                [cx + 7, 42, [1.0, 0.86, 0.22]],
                [cx - 17, 62, [0.28, 0.82, 1.0]],
                [cx + 4, 60, [1.0, 0.28, 0.35]],
                [cx + 16, 69, [1.0, 0.88, 0.30]],
                [cx - 22, 88, [1.0, 0.84, 0.24]],
                [cx - 5, 83, [0.35, 0.92, 0.48]],
                [cx + 14, 90, [1.0, 0.24, 0.28]],
                [cx + 25, 97, [0.35, 0.85, 1.0]],
            ];
            for (let i = 0; i < lights.length; i++) {
                const [lx, ly, col] = lights[i];
                const bright = ((this._lightPhase + i) % 3) !== 0;
                if (bright)
                    drawCircle(cr, lx, ly, 4.8, [col[0], col[1], col[2], 0.28]);
                drawCircle(cr, lx, ly, bright ? 2.8 : 2.0, [col[0], col[1], col[2], bright ? 1.0 : 0.45]);
            }
        } finally {
            cr.$dispose();
        }
    }

    _paintSnowman(area, sm) {
        const cr = area.get_context();
        try {
            clearCanvas(cr);
            const cx = SNOWMAN_W / 2;
            const r1 = sm.r1 ?? 16;
            const r2 = sm.r2 ?? 12;
            const r3 = sm.r3 ?? 9;
            const baseY = SNOWMAN_H - 2 - r1;

            const drawBall = (bx, by, br) => {
                drawCircle(cr, bx, by, br, [0.97, 0.985, 1.0, 0.98]);
                strokeCircle(cr, bx, by, br, 1, [0.52, 0.65, 0.82, 0.55]);
            };

            drawBall(cx, baseY, r1);
            if (sm.stage < 2) return;

            const midY = baseY - r1 - r2 + 4;
            drawBall(cx, midY, r2);
            for (const dy of [-3, 3])
                drawCircle(cr, cx, midY + dy, 1.6, [0.15, 0.17, 0.20, 1]);

            if (sm.stage < 3) return;

            // Stick arms
            strokeLine(cr, cx - r2 + 2, midY - 2, cx - r2 - 12, midY - 10, 2, [0.45, 0.28, 0.14, 1]);
            strokeLine(cr, cx + r2 - 2, midY - 2, cx + r2 + 12, midY - 10, 2, [0.45, 0.28, 0.14, 1]);

            const headY = midY - r2 - r3 + 3;
            drawBall(cx, headY, r3);

            // Coal eyes + carrot nose
            drawCircle(cr, cx - 3, headY - 2, 1.3, [0.12, 0.14, 0.17, 1]);
            drawCircle(cr, cx + 3, headY - 2, 1.3, [0.12, 0.14, 0.17, 1]);
            drawPoly(cr, [[cx, headY], [cx + 7.5, headY + 1.5], [cx, headY + 3]], [0.96, 0.48, 0.08, 1]);

            // Top hat + red ribbon
            const hatY = headY - r3 + 1;
            drawRect(cr, cx - 9, hatY - 2, 18, 3, [0.15, 0.16, 0.20, 1]);
            drawRect(cr, cx - 6, hatY - 11, 12, 9, [0.15, 0.16, 0.20, 1]);
            drawRect(cr, cx - 6, hatY - 4, 12, 2, [0.85, 0.16, 0.18, 1]);
        } finally {
            cr.$dispose();
        }
    }

    _paintTruck(area) {
        const cr = area.get_context();
        try {
            clearCanvas(cr);
            // Truck bed / body (bright snowplow yellow-orange, festive-overlay style)
            drawRect(cr, 5, 15, 40, 16, [0.92, 0.62, 0.08, 1]);
            // Cab
            drawPoly(cr, [[45, 9], [62, 9], [69, 18], [69, 31], [45, 31]], [0.98, 0.72, 0.10, 1]);
            // Windshield
            drawPoly(cr, [[49, 12], [60, 12], [65, 19], [49, 19]], [0.18, 0.25, 0.34, 0.92]);
            // Chassis bar
            drawRect(cr, 3, 30, 68, 3.5, [0.18, 0.20, 0.24, 1]);
            // Front angled snowplow blade
            drawPoly(cr, [[69, 22], [82, 19], [87, 36], [71, 36]], [0.78, 0.82, 0.88, 1]);
            strokeLine(cr, 71, 36, 87, 36, 2.5, [0.95, 0.45, 0.08, 1]);
            // Wheels
            for (const wx of [18, 55]) {
                drawCircle(cr, wx, 34, 5.5, [0.12, 0.13, 0.15, 1]);
                drawCircle(cr, wx, 34, 2.4, [0.75, 0.78, 0.82, 1]);
            }
        } finally {
            cr.$dispose();
        }
    }
}
