import * as M from './mocks.mjs';
globalThis.global = M.globalMock;
const { Overlay } = await import('../extension/overlay.js');

const assert = (c, m) => { if (!c) { console.error('FAIL:', m); process.exit(1); } };

const settings = M.makeSettings({
    enabled: true, season: 'winter', intensity: 'steady', density: 1, 'flake-size': 1, wind: 0.8, accumulate: true, 'accumulation-speed': 2,
    melt: false, 'ground-snow': true, 'ground-depth': 24, 'window-snow': false, 'dock-snow': false, 'ledge-depth': 12,
    'cursor-interaction': true, 'behind-windows': false, 'hide-on-fullscreen': true, fps: 30,
    'winter-scene': true, 'winter-house': true, 'winter-tree': true, 'winter-snowman': true, 'winter-lights': true, 'winter-truck-auto': false,
});

M.uiGroup.add_child(M.globalMock.window_group);
const ov = new Overlay(settings);
ov.enable();

const run = n => { for (let i = 0; i < n; i++) if (!M.runNextTimer()) return i; return n; };
run(3);

const sc = ov._scene;
assert(sc._root.visible === true, 'winter scene visible in winter');
assert(sc._house.visible && sc._houseLights.visible, 'christmas house and lights visible');
assert(sc._tree.visible && sc._treeLights.visible, 'christmas tree and lights visible');
assert(sc._snowman.visible, 'snowman visible');
assert(M.stats.repaints > 0 && M.stats.cairoCalls > 0, 'scene props painted with valid Cairo calls');

// Lights toggle
settings.set('winter-lights', false); run(2);
assert(!sc._houseLights.visible && !sc._treeLights.visible, 'twinkling lights toggle off');
settings.set('winter-lights', true); run(2);
assert(sc._houseLights.visible && sc._treeLights.visible, 'twinkling lights toggle back on');

// Fill ground snow and test snow cleaner truck plowing
const gnd = ov._sim.piles.get('ground:0');
assert(gnd, 'ground pile exists');
gnd.cols.fill(10);
gnd.maxH = 10;
const sumGround = () => gnd.cols.reduce((a, b) => a + b, 0);
const beforeTruck = sumGround();

assert(ov.launchTruck() === true, 'snow cleaner truck launched');
assert(sc._truckActive === true && sc._truck.visible === true, 'truck active and visible');
assert(sc.busy === true, 'scene reports busy while truck drives');

// Advance enough frames for truck to cross 1366px at 115px/s (~13s + margin)
run(30 * 16);
const afterTruck = sumGround();
assert(sc._truckActive === false && sc._truck.visible === false, 'truck hides after crossing screen');
assert(afterTruck < beforeTruck * 0.25, `truck plowed ground snow: ${beforeTruck.toFixed(0)} → ${afterTruck.toFixed(0)}`);
console.log(`truck plowed ground: ${beforeTruck.toFixed(0)} → ${afterTruck.toFixed(0)}`);

// Test snowball throw, arc, burst, deposit, and 3-snowball snowman building
M.globalMock.pointer = [520, 420];
run(1);
const beforeBall = sumGround();
for (let step = 1; step <= 3; step++) {
    assert(ov.throwSnowball() === true, `snowball #${step} launched`);
    assert(sc._snowballs.length === 1 && sc.busy === true, `snowball #${step} tracked while flying`);
    run(30 * 4);
    assert(sc._snowballs.length === 0, `snowball #${step} burst after landing`);
    assert(sc._builtSnowmen.length === 1 && sc._builtSnowmen[0].stage === step, `snowball #${step} built snowman stage ${step}`);
}
console.log(`snowball built full snowman (stage=${sc._builtSnowmen[0].stage}), ground ${beforeBall.toFixed(0)} → ${sumGround().toFixed(0)}`);

// Test auto snow cleaner truck triggers immediately when ground snow is high
settings.set('winter-truck-auto', true);
sc._truckCooldown = 0;
sc._truckCheckT = 0;
gnd.cols.fill(22);
gnd.maxH = 22;
run(30 * 2);
assert(sc._truckActive === true, 'auto truck launches automatically when ground snow is high');
run(30 * 16);
assert(sc._truckActive === false && sumGround() < 22 * gnd.n * 0.25, 'auto truck finished plowing high snow');
settings.set('winter-truck-auto', false);

// Test cursor snowball head placement even when cursor is raised above the ground pile (y = 700, ground = 768)
ov.clear();
M.globalMock.pointer = [720, 700];
run(1);
assert(ov.throwSnowball() === true, 'start base'); run(30 * 4);
assert(ov.throwSnowball() === true, 'add torso'); run(30 * 4);
assert(sc._builtSnowmen.length === 1 && sc._builtSnowmen[0].stage === 2, 'snowman at stage 2 before head');
sc._heldBall = {x: sc._builtSnowmen[0].x, y: 700, r: 10, stillT: 0.42, age: 0.5, area: new M.St.DrawingArea({width: 44, height: 44})};
sc._fxLayer.add_child(sc._heldBall.area);
run(5);
assert(sc._heldBall === null && sc._builtSnowmen[0].stage === 3, 'head stacks immediately even when cursor is raised above ground');

// Test held snowball can be carried without auto-dropping, and only drops after long idle in mid-air
M.globalMock.pointer = [200, 300];
run(8);
sc._heldBall = {x: 200, y: 300, r: 10, stillT: 0.2, age: 0.5, area: new M.St.DrawingArea({width: 44, height: 44})};
sc._fxLayer.add_child(sc._heldBall.area);
run(6);
assert(sc._heldBall !== null, 'held snowball stays held during normal brief pauses');
sc._heldBall.stillT = 1.78;
run(5);
assert(sc._heldBall === null, 'held snowball drops off cursor after ~1.8s idle in mid-air');
run(30 * 3);
assert(sc._snowballs.length === 0, 'dropped snowball falls and lands cleanly');

// Test hiding house, tree, and starter snowman when an app window is open
const appWin = M.makeWindow(99, 100, 100, 600, 400);
M.globalMock._windows = [appWin];
ov._surfAt = 0;
run(2);
assert(!sc._house.visible && !sc._tree.visible && !sc._snowman.visible, 'house, tree, and starter snowman hide when an app window is open');
appWin.win.minimized = true;
ov._surfAt = 0;
run(2);
assert(sc._house.visible && sc._tree.visible && sc._snowman.visible, 'house, tree, and starter snowman return when desktop is clear');
M.globalMock._windows = [];

// Test clearing removes built snowmen
ov.clear();
assert(sc._builtSnowmen.length === 0, 'clear removes built snowmen');

// Test season switching hides winter props
settings.set('season', 'summer'); run(3);
assert(sc._root.visible === false, 'winter scene hidden in summer');
assert(ov.launchTruck() === false, 'truck blocked outside winter');
assert(ov.throwSnowball() === false, 'snowball blocked outside winter');

settings.set('season', 'winter'); run(3);
assert(sc._root.visible === true && sc._house.visible && sc._tree.visible && sc._snowman.visible, 'winter scene returns in winter');

// Individual prop toggles
settings.set('winter-house', false); run(1);
assert(!sc._house.visible && !sc._houseLights.visible, 'house toggle works');
settings.set('winter-tree', false); run(1);
assert(!sc._tree.visible && !sc._treeLights.visible, 'tree toggle works');
settings.set('winter-snowman', false); run(1);
assert(!sc._snowman.visible, 'snowman toggle works');

ov.disable();
console.log(`actors created ${M.stats.actorsCreated}, destroyed ${M.stats.actorsDestroyed}`);
console.log('OK');
