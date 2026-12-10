// Run with: node --test test/lighting-rig.test.cjs
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { test } = require('node:test');
const { runInNewContext } = require('node:vm');

const source = readFileSync(join(__dirname, '../asset/js/lighting-rig.js'), 'utf8');

function load() {
    const window = {};
    runInNewContext(source, { window, console });
    return window.ThreeDViewerLighting;
}

const lighting = load();
const element = (dataset) => ({ dataset });
const close = (actual, expected, message) => assert.ok(Math.abs(actual - expected) < 1e-9, `${message}: ${actual}`);

test('parse: no rig without data-lights, or when it is not JSON', () => {
    assert.equal(lighting.parse(element({})), null);
    assert.equal(lighting.parse(element({ lights: '{' })), null);
    assert.equal(lighting.parse(null), null);
});

test('parse: values are checked, clamped and limited to four lights', () => {
    const lights = [
        { color: '#FF0000', strength: 9, azimuth: -400, elevation: 120 },
        { color: 'red', strength: 'x' },
        { color: '#0000ff', strength: 1, azimuth: 0, elevation: -120 }
    ].concat(Array(3).fill({ color: '#00ff00', strength: 1, azimuth: 10, elevation: 20 }));
    const rig = lighting.parse(element({
        lights: JSON.stringify({ ambient: { color: '#ABCDEF', strength: -1 }, lights })
    }));
    assert.deepEqual(JSON.parse(JSON.stringify(rig.ambient)), { color: '#abcdef', strength: 0 });
    assert.equal(rig.lights.length, 4);
    assert.deepEqual(
        JSON.parse(JSON.stringify(rig.lights[0])),
        { color: '#ff0000', strength: 3, azimuth: -180, elevation: 90 }
    );
    assert.deepEqual(
        JSON.parse(JSON.stringify(rig.lights[1])),
        { color: '#ffffff', strength: 0, azimuth: 0, elevation: 45 }
    );
    assert.equal(rig.lights[2].elevation, -90, 'From below, down to underneath');
});

test('brightness: 1 by default, clamped otherwise', () => {
    assert.equal(lighting.brightness(element({})), 1);
    assert.equal(lighting.brightness(element({ lightBrightness: '0' })), 0);
    assert.equal(lighting.brightness(element({ lightBrightness: '1.5' })), 1.5);
    assert.equal(lighting.brightness(element({ lightBrightness: '7' })), 3);
    assert.equal(lighting.brightness(element({ lightBrightness: 'bright' })), 1);
});

// The ranges as src/Settings/Lighting.php writes them, so that a change there fails here until
// lighting-rig.js follows it
function phpRanges() {
    const php = readFileSync(join(__dirname, '../src/Settings/Lighting.php'), 'utf8');
    const maxLights = Number(/const MAX_LIGHTS = (\d+);/.exec(php)[1]);
    const block = /const RANGES = \[([\s\S]*?)\];/.exec(php)[1];
    const number = (text) => (text.trim() === 'self::MAX_LIGHTS' ? maxLights : Number(text));
    const ranges = {};
    for (const [, name, min, max] of block.matchAll(/'(\w+)' => \[([^,\]]+), ([^\]]+)\]/g)) {
        ranges[name] = [number(min), number(max)];
    }
    return { maxLights, ranges };
}

test('ranges: parse() and brightness() clamp to Lighting::RANGES and MAX_LIGHTS in PHP', () => {
    const { maxLights, ranges } = phpRanges();
    for (const name of ['brightness', 'strength', 'count', 'azimuth', 'elevation']) {
        assert.ok(Array.isArray(ranges[name]) && ranges[name].every(Number.isFinite), `${name} read from PHP`);
    }
    assert.equal(ranges.count[1], maxLights);

    const [bMin, bMax] = ranges.brightness;
    assert.equal(lighting.brightness(element({ lightBrightness: String(bMin - 100) })), bMin, 'brightness min');
    assert.equal(lighting.brightness(element({ lightBrightness: String(bMax + 100) })), bMax, 'brightness max');

    const rigAt = (pick) => lighting.parse(element({ lights: JSON.stringify({
        ambient: { color: '#ffffff', strength: pick('strength') },
        lights: Array(maxLights + 2).fill({
            color: '#ffffff', strength: pick('strength'), azimuth: pick('azimuth'), elevation: pick('elevation')
        })
    }) }));
    const low = rigAt((name) => ranges[name][0] - 100);
    const high = rigAt((name) => ranges[name][1] + 100);
    assert.equal(low.ambient.strength, ranges.strength[0], 'ambient strength min');
    assert.equal(high.ambient.strength, ranges.strength[1], 'ambient strength max');
    assert.equal(high.lights.length, ranges.count[1], 'at most MAX_LIGHTS lights');
    for (const name of ['strength', 'azimuth', 'elevation']) {
        assert.equal(low.lights[0][name], ranges[name][0], `${name} min`);
        assert.equal(high.lights[0][name], ranges[name][1], `${name} max`);
    }
});

test('direction: relative to the side the camera looks from', () => {
    const front = { x: 0, z: 1 };
    const d = (az, el, back, lh) => lighting.direction(az, el, back, lh);
    const check = (v, x, y, z, message) => {
        close(v.x, x, `${message} x`);
        close(v.y, y, `${message} y`);
        close(v.z, z, `${message} z`);
    };
    check(d(0, 0, front, false), 0, 0, 1, 'from the camera');
    check(d(90, 0, front, false), 1, 0, 0, 'from the right, right-handed');
    check(d(90, 0, front, true), -1, 0, 0, 'from the right, left-handed');
    check(d(180, 0, front, false), 0, 0, -1, 'from behind');
    check(d(-30, 90, front, false), 0, 1, 0, 'overhead');
    // A camera at (1, 1, 1), as the STL viewer's: 0 degrees is from its side, level
    check(d(0, 0, lighting.backFrom({ x: 5, y: 5, z: 5 }, { x: 0, y: 0, z: 0 }), false),
        Math.SQRT1_2, 0, Math.SQRT1_2, 'from an oblique camera');
});

test('angles: the inverse of direction, in whole degrees', () => {
    const backs = [{ x: 0, z: 1 }, { x: Math.SQRT1_2, z: Math.SQRT1_2 }, { x: -0.6, z: 0.8 }];
    for (const back of backs) {
        for (const leftHanded of [false, true]) {
            for (const [azimuth, elevation] of [[0, 0], [90, 10], [-135, 45], [180, 30], [37, 89]]) {
                const d = lighting.direction(azimuth, elevation, back, leftHanded);
                const a = lighting.angles({ x: d.x * 3, y: d.y * 3, z: d.z * 3 }, back, leftHanded);
                assert.equal(Math.abs(a.azimuth), Math.abs(azimuth), `azimuth ${azimuth}`);
                if (Math.abs(azimuth) !== 180) {
                    assert.equal(a.azimuth, azimuth, `azimuth ${azimuth}`);
                }
                assert.equal(a.elevation, elevation, `elevation ${elevation}`);
            }
        }
    }
    assert.deepEqual(
        JSON.parse(JSON.stringify(lighting.angles({ x: 0, y: 5, z: 0 }, { x: 0, z: 1 }, false))),
        { azimuth: 0, elevation: 90 }
    );
    assert.equal(lighting.angles({ x: 0, y: -1, z: 1 }, { x: 0, z: 1 }, false).elevation, -45, 'from below: below level');
});

test('ready, onChange and hasControls: the events between a viewer and its controls', () => {
    const events = [];
    const listeners = {};
    const element = {
        dataset: { lightingControls: 'true' },
        dispatchEvent: (event) => events.push(event),
        addEventListener: (type, listener) => { listeners[type] = listener; }
    };
    class CustomEvent {
        constructor(type, init) {
            this.type = type;
            this.detail = init.detail;
        }
    }
    const window = {};
    runInNewContext(source, { window, console, CustomEvent });
    const helpers = window.ThreeDViewerLighting;
    const detail = { mode: 'model', lights: [] };
    helpers.ready(element, detail);
    assert.equal(element.threedviewerLighting, detail);
    assert.equal(events[0].type, 'threedviewer:lighting-ready');
    assert.equal(events[0].detail, detail);

    let applied = null;
    helpers.onChange(element, (d) => { applied = d; });
    listeners['threedviewer:lighting']({ detail: { mode: 'viewer' } });
    assert.deepEqual(applied, { mode: 'viewer' });

    assert.equal(helpers.hasControls(element), true);
    assert.equal(helpers.hasControls({ dataset: {} }), false);
    assert.equal(helpers.hasControls(null), false);
});

test('backFrom: a camera straight above counts as in front', () => {
    assert.deepEqual(
        JSON.parse(JSON.stringify(lighting.backFrom({ x: 0, y: 9, z: 0 }, { x: 0, y: 0, z: 0 }))),
        { x: 0, z: 1 }
    );
});

test('environment: ambient everywhere, and each light brightest from its direction', () => {
    const ambientOnly = lighting.environment({ ambient: { color: '#ffffff', strength: 0.6 }, lights: [] }, { x: 0, z: 1 });
    assert.equal(ambientOnly.width, 256);
    assert.equal(ambientOnly.height, 128);
    assert.ok(ambientOnly.data.every((v) => Math.abs(v - 0.6) < 1e-6));

    const rig = { ambient: { color: '#000000', strength: 0 }, lights: [
        { color: '#ff0000', strength: 1, azimuth: 90, elevation: 0 }
    ] };
    const image = lighting.environment(rig, { x: 0, z: 1 });
    let brightest = 0;
    for (let i = 1; i < image.width * image.height; i++) {
        if (image.data[i * 3] > image.data[brightest * 3]) {
            brightest = i;
        }
    }
    // +x is halfway round, on the middle rows
    const row = Math.floor(brightest / image.width);
    const column = brightest % image.width;
    assert.ok(Math.abs(column - image.width / 2) <= 1, `column ${column}`);
    assert.ok(Math.abs(row - image.height / 2) <= 1, `row ${row}`);
    assert.equal(image.data[brightest * 3 + 1], 0, 'red light has no green');
});

test('rgbe: a Radiance header, then four bytes per pixel that decode to the radiance', () => {
    const image = { width: 2, height: 1, data: Float32Array.from([0.5, 0.25, 0, 10, 0, 0]) };
    const bytes = lighting.rgbe(image);
    const header = '#?RADIANCE\nFORMAT=32-bit_rle_rgbe\n\n-Y 1 +X 2\n';
    assert.equal(Buffer.from(bytes.slice(0, header.length)).toString(), header);
    const pixels = bytes.slice(header.length);
    assert.equal(pixels.length, 8);
    const decode = (o) => [0, 1, 2].map((k) => pixels[o + k] * Math.pow(2, pixels[o + 3] - 136));
    assert.deepEqual(decode(0), [0.5, 0.25, 0]);
    close(decode(4)[0], 10, 'bright red');
});

/**
 * A viewer for controller(): its turns are angles about the up axis, its camera an angle that the
 * test sets, and it records what the controller asks of it.
 */
function fakeViewer(options) {
    const listeners = {};
    const events = [];
    const element = {
        dataset: options.controls ? { lightingControls: 'true' } : {},
        addEventListener: (type, listener) => { listeners[type] = listener; },
        dispatchEvent: (event) => events.push(event)
    };
    class CustomEvent {
        constructor(type, init) {
            this.type = type;
            this.detail = init.detail;
        }
    }
    const window = {};
    runInNewContext(source, { window, console, CustomEvent });
    const viewer = {
        element,
        camera: 0,
        follow: null,
        set: [],
        placed: null,
        ready: () => events.find((event) => event.type === 'threedviewer:lighting-ready'),
        turned: () => JSON.parse(JSON.stringify(events
            .filter((event) => event.type === 'threedviewer:lighting-turned').map((e) => e.detail.lights))),
        change: (detail) => listeners['threedviewer:lighting']({ detail }),
        panel: (open) => listeners['threedviewer:lighting-panel']({ detail: { open } }),
        frame: () => viewer.placed.frame
    };
    window.ThreeDViewerLighting.controller(element, {
        lights: options.lights,
        back: { x: 0, z: 1 },
        leftHanded: false,
        mode: options.mode || 'model',
        turns: options.turns === null ? null : {
            identity: () => 0,
            clone: (turn) => turn,
            then: (first, second) => first + second,
            invert: (turn) => -turn,
            // Ry: a turn of 90 takes +z (the camera's side in the default view) to +x
            apply: (turn, v) => {
                const a = turn * Math.PI / 180;
                return { x: v.x * Math.cos(a) + v.z * Math.sin(a), y: v.y, z: -v.x * Math.sin(a) + v.z * Math.cos(a) };
            },
            camera: () => viewer.camera,
            since: (start) => viewer.camera - start
        },
        follow: (update) => { viewer.follow = update; },
        set: (light) => viewer.set.push(JSON.parse(JSON.stringify(light))),
        place: (lights, frame) => { viewer.placed = { lights: JSON.parse(JSON.stringify(lights)), frame }; }
    });
    // The panel open, unless the test says otherwise
    if (options.controls && options.open !== false) {
        viewer.panel(true);
    }
    return viewer;
}

// A light 54.7 degrees up, as the Babylon.js directional preset: shown as 55
const PRESET = [
    { id: 'ambient', kind: 'ambient', color: '#ffffff', strength: 0.6 },
    { id: 'key', kind: 'key', color: '#ffffff', strength: 0.8333, direction: { x: 1, y: 2, z: -1 } }
];
const lightsOf = (viewer) => JSON.parse(JSON.stringify(viewer.ready().detail.lights));

test('controller: reports the lights as the controls show them, and places them as given', () => {
    const viewer = fakeViewer({ controls: true, lights: PRESET });
    assert.deepEqual(viewer.ready().detail.mode, 'model');
    assert.deepEqual(lightsOf(viewer), [
        { id: 'ambient', kind: 'ambient', color: '#ffffff', strength: 0.6 },
        { id: 'key', kind: 'key', color: '#ffffff', strength: 0.83, azimuth: 135, elevation: 55 }
    ]);
    assert.deepEqual(viewer.placed.lights[1].direction, { x: 1, y: 2, z: -1 }, 'Exactly as given');
    assert.equal(viewer.frame(), 0);
});

test('controller: a change applies only what it changes, so the rest stay exact', () => {
    const viewer = fakeViewer({ controls: true, lights: PRESET });
    const shown = lightsOf(viewer);

    shown[0].strength = 1.2;
    viewer.change({ mode: 'model', lights: shown });
    assert.equal(viewer.set.length, 1);
    assert.equal(viewer.set[0].strength, 1.2);
    assert.equal(viewer.placed.lights[1].strength, 0.8333, 'Not the rounded 0.83');
    assert.deepEqual(viewer.placed.lights[1].direction, { x: 1, y: 2, z: -1 }, 'Not the rounded angles');

    shown[1].elevation = 90;
    viewer.change({ mode: 'model', lights: shown });
    const direction = viewer.placed.lights[1].direction;
    close(direction.y, 1, 'Moved overhead');
    assert.equal(viewer.set.length, 2, 'A moved light is set too');
});

test('controller: fixed to the viewer, the frame turns with the camera from the switch, both ways', () => {
    const viewer = fakeViewer({ controls: true, lights: PRESET });
    const shown = lightsOf(viewer);

    viewer.camera = 10;
    viewer.change({ mode: 'viewer', lights: shown });
    assert.equal(typeof viewer.follow, 'function');
    viewer.camera = 40;
    viewer.follow();
    assert.equal(viewer.frame(), 30, 'Turned as far as the camera since the switch');

    viewer.change({ mode: 'model', lights: shown });
    viewer.camera = 100;
    viewer.follow();
    viewer.change({ mode: 'model', lights: shown });
    assert.equal(viewer.frame(), 30, 'Kept where it had got to');

    viewer.change({ mode: 'viewer', lights: shown });
    viewer.camera = 110;
    viewer.follow();
    assert.equal(viewer.frame(), 40, 'And on from there, without a jump');
});

test('controller: Reset restores the lights and frame, in the starting mode', () => {
    const viewer = fakeViewer({ controls: true, lights: PRESET, mode: 'viewer' });
    assert.equal(viewer.ready().detail.mode, 'viewer');
    assert.equal(typeof viewer.follow, 'function', 'Following from the start');
    const initial = lightsOf(viewer);
    const shown = lightsOf(viewer);

    viewer.camera = 50;
    shown[1].azimuth = 0;
    shown[1].color = '#ff0000';
    viewer.change({ mode: 'model', lights: shown });
    assert.equal(viewer.frame(), 50);

    viewer.camera = 70;
    const reports = viewer.turned().length;
    viewer.change({ reset: true, mode: 'viewer', lights: initial });
    viewer.follow();
    assert.equal(viewer.frame(), 70, 'Where the untouched lights would be: turned with the camera since the start');
    assert.deepEqual(viewer.placed.lights[1].direction, { x: 1, y: 2, z: -1 });
    assert.equal(viewer.placed.lights[1].color, '#ffffff');
    assert.equal(viewer.set.slice(-2)[1].color, '#ffffff', 'Each light set again');
    const after = viewer.turned().slice(reports).flat().filter((light) => light.id === 'key').pop();
    assert.ok(!after || (after.azimuth === initial[1].azimuth && after.elevation === initial[1].elevation),
        'The sliders show the starting directions');
    viewer.camera = 100;
    viewer.follow();
    assert.equal(viewer.frame(), 100, 'And keeps following the camera');
});

test('controller: Reset fixed to the model puts the lights back in the scene, wherever the camera is', () => {
    const viewer = fakeViewer({ controls: true, lights: PRESET, mode: 'model' });
    const initial = lightsOf(viewer);
    viewer.camera = 50;
    viewer.change({ mode: 'viewer', lights: initial });
    viewer.camera = 80;
    viewer.follow();
    assert.equal(viewer.frame(), 30);
    viewer.change({ reset: true, mode: 'model', lights: initial });
    assert.equal(viewer.frame(), 0, 'Back where they started in the scene');
    viewer.camera = 120;
    viewer.follow && viewer.follow();
    assert.equal(viewer.frame(), 0, 'And staying there');
    const shown = viewer.turned().flat().filter((light) => light.id === 'key').pop();
    assert.equal(shown.azimuth, ((initial[1].azimuth - 120 + 540) % 360) - 180, 'Seen from the camera, turned by its 120 degrees');
});

test('controller: fixed to the model, the directions are reported only while the panel is open', () => {
    const viewer = fakeViewer({ controls: true, lights: PRESET, open: false });
    assert.equal(viewer.follow, null, 'Not following the camera with the panel closed');
    viewer.camera = 30;
    assert.deepEqual(viewer.turned(), []);

    viewer.panel(true);
    assert.deepEqual(viewer.turned(), [[{ id: 'key', azimuth: 105, elevation: 55 }]], 'Caught up as it opens: 135, turned by -30');
    assert.equal(typeof viewer.follow, 'function', 'Following while open');
    viewer.camera = 40;
    viewer.follow();
    assert.equal(viewer.turned().length, 2);

    viewer.panel(false);
    assert.equal(viewer.follow, null, 'Not once it closes');

    const fixed = fakeViewer({ controls: true, lights: PRESET, mode: 'viewer', open: false });
    assert.equal(typeof fixed.follow, 'function', 'Fixed to the viewer, following the camera to turn the lights, open or not');
    fixed.panel(true);
    fixed.panel(false);
    assert.equal(typeof fixed.follow, 'function');
});

test('controller: without controls it only keeps the lighting fixed; without turns, to the model', () => {
    const viewer = fakeViewer({ controls: false, lights: PRESET, mode: 'viewer' });
    assert.equal(viewer.ready(), undefined, 'Nothing reported');
    viewer.camera = 25;
    viewer.follow();
    assert.equal(viewer.frame(), 25);

    const fixed = fakeViewer({ controls: true, lights: PRESET, mode: 'viewer', turns: null });
    assert.equal(fixed.follow, null);
    assert.equal(fixed.ready().detail.mode, 'model');
    assert.equal(fixed.frame(), null);
});

/**
 * A rig's light strengths in the Babylon.js viewer once a model has loaded, one mesh per material:
 * 'default' (none of its own, so the scene's default standard material, as STL meshes get),
 * 'standard' or 'pbr'. Run with lighting-rig.js against just enough of Babylon.js.
 */
function babylonRigStrengths(materials) {
    class Vector3 {
        constructor(x = 0, y = 0, z = 0) { Object.assign(this, { x, y, z }); }
        static Zero() { return new Vector3(); }
        static Center() { return new Vector3(); }
        static TransformNormal(v) { return v.clone(); }
        clone() { return new Vector3(this.x, this.y, this.z); }
        negate() { return new Vector3(-this.x, -this.y, -this.z); }
        subtract() { return new Vector3(); }
    }
    const matrix = { multiply: () => matrix, clone: () => matrix, getRotationMatrix: () => matrix };
    const colour = { r: 1, g: 1, b: 1, clone: () => colour, toHexString: () => '#FFFFFF' };
    class Light {
        constructor(name, vector, scene) {
            this.name = name;
            this.direction = vector;
            this.diffuse = colour;
            scene.lights.push(this);
        }
    }
    class StandardMaterial {}
    class PBRMaterial {}
    class Camera {
        constructor() { this.alpha = Math.PI / 2; }
        setTarget() {}
        attachControl() {}
        getTarget() { return new Vector3(); }
        getBehaviorByName() { return null; }
        getViewMatrix() { return matrix; }
        getWorldMatrix() { return matrix; }
    }
    Camera.prototype.inputs = { attached: { mousewheel: {} } };
    const make = { default: () => undefined, standard: () => new StandardMaterial(), pbr: () => new PBRMaterial() };
    const meshes = materials.map((material, i) => ({ name: 'mesh' + i, material: make[material]() }));
    const BABYLON = {
        Engine: class { runRenderLoop() {} },
        Scene: class {
            constructor() {
                this.lights = [];
                this.meshes = [];
                this.defaultMaterial = new StandardMaterial();
                this.onBeforeRenderObservable = { add: () => ({}), remove() {} };
            }
        },
        Color3: { FromHexString: () => colour, Black: () => colour },
        Color4: class {},
        ArcRotateCamera: Camera,
        UniversalCamera: class {},
        HemisphericLight: class extends Light {},
        DirectionalLight: class extends Light {},
        PointLight: class extends Light {},
        StandardMaterial,
        PBRMaterial,
        Vector3,
        Matrix: { Identity: () => matrix, Invert: () => matrix },
        Mesh: { MinMax: () => ({ min: new Vector3(), max: new Vector3() }) },
        BoundingInfo: class { constructor() { this.boundingSphere = { radius: 1 }; } },
        SceneLoader: {
            Append(root, file, scene, onSuccess) { scene.meshes.push(...meshes); onSuccess(scene); }
        }
    };
    const rig = { ambient: { color: '#ffffff', strength: 0.6 },
        lights: [{ color: '#ffffff', strength: 0.8, azimuth: 0, elevation: 45 }] };
    let scene;
    const canvas = { dataset: { modelUrl: '/files/model', camera: 'arcRotate', environment: 'none',
        lights: JSON.stringify(rig), lightBrightness: '2' } };
    const window = { BABYLON, addEventListener() {} };
    const context = { BABYLON, window, console, CustomEvent: class {},
        document: { readyState: 'complete', querySelectorAll: () => [canvas], getElementById: () => null } };
    runInNewContext(source, context);
    const Scene = BABYLON.Scene;
    BABYLON.Scene = class extends Scene { constructor() { super(); scene = this; } };
    runInNewContext(readFileSync(join(__dirname, '../asset/js/babylon-viewer.js'), 'utf8'), context);
    return Object.fromEntries(scene.lights.map((light) => [light.name, light.intensity]));
}

test('Babylon.js rig: lights scaled by pi for PBR materials only, as standard materials do not divide', () => {
    // Brightness 2: the ambient light 0.6 and light 1 0.8 become 1.2 and 1.6 before any scaling
    for (const [name, materials, scale] of [
        ['an STL model, on the default material', ['default'], 1],
        ['standard materials', ['standard', 'default'], 1],
        ['a glTF model, with PBR materials', ['pbr'], Math.PI],
        ['standard and PBR materials together', ['standard', 'pbr'], Math.PI]
    ]) {
        const strengths = babylonRigStrengths(materials);
        close(strengths.rigAmbient, 1.2, `${name}: the ambient light is never scaled`);
        close(strengths.rigLight1, 1.6 * scale, `${name}: light 1`);
    }
});

/**
 * model-viewer-lighting.js run with lighting-rig.js and the vendored three.js's Quaternion and
 * Euler (r120, which names invert() inverse()), with model-viewer's own environment, its camera
 * starting at `start`. turn() is the environment's turn now, as a quaternion.
 */
function modelViewerHarness(start, autoRotate = true, options = {}) {
    const three = { window: {}, self: {}, console };
    three.self = three.window;
    runInNewContext(readFileSync(join(__dirname, '../asset/vendor/three/three.min.js'), 'utf8'), three);
    const THREE = three.window.THREE || three.THREE;
    THREE.Quaternion.prototype.invert = THREE.Quaternion.prototype.inverse;
    // model-viewer's shadow, as it handles it: through the scene, 0.5 x the element's shadowIntensity, with
    // any shadow baked into the model shown at 0, and neither until a model is loaded (_currentGLTF)
    const baked = { visible: false };
    const scene = { environmentRotation: new THREE.Euler(), quaternion: new THREE.Quaternion(),
        position: new THREE.Vector3(), queueRender() {},
        shadow: null, shadowIntensity: 0, _currentGLTF: options.unloaded ? null : {},
        // Also called as the model is framed, first with false
        setBakedShadowVisibility(t = this.shadowIntensity <= 0) {
            baked.visible = t;
        },
        setShadowIntensity(t) {
            this.shadowIntensity = t;
            if (!this._currentGLTF) {
                return;
            }
            this.setBakedShadowVisibility();
            if (t > 0 && !this.shadow) {
                this.shadow = { intensity: 0, setIntensity(v) { this.intensity = v; } };
            }
            if (this.shadow) {
                this.shadow.setIntensity(t);
            }
        } };
    // Unloaded, model-viewer creates the shadow only as the model loads
    if (!options.unloaded) {
        scene.setShadowIntensity(options.strength === undefined ? 0.3 : options.strength);
    }
    const listeners = {};
    const frames = [];
    const events = [];
    let camera = start;
    const viewer = {
        turntableRotation: 0,
        autoRotate,
        dataset: Object.assign({ lightingMode: 'model', lightingControls: 'true' }, options.dataset),
        style: { setProperty() {} },
        exposure: options.exposure === undefined ? 1 : options.exposure,
        loaded: !options.unloaded,
        getCameraOrbit: () => ({ theta: camera.theta * Math.PI / 180, phi: camera.phi * Math.PI / 180 }),
        registerEffectComposer: (composer) => composer.setMainScene(scene),
        unregisterEffectComposer() {},
        addEventListener: (type, listener) => { listeners[type] = listener; },
        removeEventListener() {},
        dispatchEvent: (event) => { events.push(event); }
    };
    let urls = 0;
    const revoked = [];
    class CustomEvent { constructor(type, init) { this.type = type; this.detail = init.detail; } }
    const window = { customElements: { whenDefined: () => ({ then: (go) => go() }) } };
    const context = { window, console, CustomEvent, customElements: window.customElements,
        requestAnimationFrame: (f) => frames.push(f), setTimeout, clearTimeout, Blob: class {},
        URL: { createObjectURL: () => 'blob:rig' + ++urls, revokeObjectURL: (url) => revoked.push(url) },
        document: { readyState: 'complete', querySelectorAll: () => [viewer] } };
    // model-viewer's cache of environments, reached as model-viewer-lighting.js does, if wanted: a Map
    // of the script's own realm, for its instanceof check
    const cache = options.cache ? runInNewContext('new Map()', context) : null;
    if (cache) {
        viewer[Symbol('renderer')] = { textureUtils: { skyboxCache: cache } };
    }
    if (options.setUp) {
        options.setUp(scene, viewer);
    }
    runInNewContext(source, context);
    runInNewContext(readFileSync(join(__dirname, '../asset/js/model-viewer-lighting.js'), 'utf8'), context);

    // The environment's turn, from the angles it is sampled through: R_XYZ(-e) is the turn's inverse
    const turn = () => new THREE.Quaternion().setFromEuler(new THREE.Euler(
        -scene.environmentRotation.x, -scene.environmentRotation.y, -scene.environmentRotation.z, 'XYZ')).inverse();
    // Auto-rotate: turn the model on its turntable, then run a frame
    const spin = (degrees) => {
        viewer.turntableRotation = degrees * Math.PI / 180;
        frames.splice(0).forEach((f) => f());
    };
    // model-viewer starting to load the environment it was given, as it does once on screen. fail()
    // rejects it; model-viewer then clears its environment, unless told not to (not an Error), once
    // its own promises have settled. show() resolves it with its texture.
    const loaded = {};
    const load = () => {
        let fail;
        const loading = new Promise((resolve, reject) => {
            loaded[viewer.environmentImage] = () => resolve({ dispose() {} });
            fail = (cleared = true) => {
                reject(new Error('Failed'));
                Promise.resolve().then(() => Promise.resolve()).then(() => {
                    if (cleared) {
                        scene.environment = null;
                    }
                });
            };
        });
        loading.catch(() => {});
        cache.set(viewer.environmentImage, loading);
        return { fail };
    };
    return { THREE, listeners, turn, events, spin, frames, scene, baked, load, viewer, revoked,
        created: () => urls,
        move: (to) => { camera = to; },
        // Run the frames requested, as the browser does
        frame: () => frames.splice(0).forEach((f) => f()),
        // model-viewer showing the environment it was loading: the event, then the map in the scene
        show: () => {
            listeners['environment-change']();
            if (loaded[viewer.environmentImage]) {
                loaded[viewer.environmentImage]();
            }
            scene.environment = { name: viewer.environmentImage };
        },
        // A light dragged to an elevation, 30 degrees round
        drag: (elevation, mode = 'model') => listeners['threedviewer:lighting']({ detail: { mode, lights: [
            { id: 'light1', azimuth: 30, elevation }
        ] } }) };
}

test('model-viewer: without auto-rotate, nothing watches the turntable every frame', () => {
    assert.equal(modelViewerHarness({ theta: 0, phi: 75 }, false).frames.length, 0);
    assert.equal(modelViewerHarness({ theta: 0, phi: 75 }, true).frames.length, 1);
});

/**
 * model-viewer's environment turn once the camera has orbited from `start` to `orbit` with the
 * lighting fixed to the viewer and then moved to `end`: the turn since the switch.
 */
function modelViewerTurn(start, orbit, end) {
    const { THREE, listeners, turn, move } = modelViewerHarness(start);
    move(orbit);
    listeners['threedviewer:lighting']({ detail: { mode: 'viewer', lights: [] } });
    const atSwitch = turn();
    move(end);
    listeners['camera-change']();
    return { THREE, since: turn().multiply(atSwitch.inverse()) };
}

test('model-viewer: fixed to the viewer after orbiting, the lighting turns as the camera does', () => {
    // Orbited a quarter round, then fixed to the viewer and dragged upwards: the camera tilts about
    // the axis across its view, so the environment must too, not about the world's x axis
    for (const [orbit, end] of [
        [{ theta: 90, phi: 75 }, { theta: 90, phi: 55 }],
        [{ theta: -40, phi: 80 }, { theta: 30, phi: 100 }],
        [{ theta: 0, phi: 75 }, { theta: 60, phi: 60 }]
    ]) {
        const { THREE, since } = modelViewerTurn({ theta: 0, phi: 75 }, orbit, end);
        const side = (o) => new THREE.Vector3(0, 1, 0).applyQuaternion(new THREE.Quaternion().setFromEuler(
            new THREE.Euler(o.phi * Math.PI / 180, o.theta * Math.PI / 180, 0, 'YXZ')));
        const expected = new THREE.Quaternion().setFromEuler(new THREE.Euler(end.phi * Math.PI / 180,
            end.theta * Math.PI / 180, 0, 'YXZ')).multiply(new THREE.Quaternion().setFromEuler(
            new THREE.Euler(orbit.phi * Math.PI / 180, orbit.theta * Math.PI / 180, 0, 'YXZ')).inverse());
        const name = `from ${JSON.stringify(orbit)} to ${JSON.stringify(end)}`;
        close(Math.abs(since.dot(expected)), 1, `${name}: the environment turns as the camera`);
        const moved = side(orbit).applyQuaternion(since);
        close(moved.distanceTo(side(end)), 0, `${name}: the camera's side at the switch turns to its side now`);
    }
});

test('model-viewer: its own environment\'s light comes from the direction set, wherever the camera starts', () => {
    for (const theta of [0, 50, -120]) {
        const { THREE, listeners, turn } = modelViewerHarness({ theta, phi: 75 });
        // Straight at the camera's side and 30 degrees up, as seen from the default view
        listeners['threedviewer:lighting']({ detail: { mode: 'model', lights: [
            { id: 'environment', kind: 'environment', strength: 1, azimuth: 0, elevation: 30 }
        ] } });
        const overhead = new THREE.Vector3(0, 1, 0).applyQuaternion(turn());
        const t = theta * Math.PI / 180, e = Math.PI / 6;
        const expected = new THREE.Vector3(Math.sin(t) * Math.cos(e), Math.sin(e), Math.cos(t) * Math.cos(e));
        close(overhead.distanceTo(expected), 0, `camera starting at theta ${theta}`);
    }
});

test('controller: fixed to the model, turning the camera turns the lights round the view, and says so', () => {
    const viewer = fakeViewer({ controls: true, lights: PRESET });
    assert.equal(typeof viewer.follow, 'function', 'Following the camera, to report');
    viewer.follow();
    assert.deepEqual(viewer.turned(), [], 'Nothing to report until the camera turns');

    // The key light is 135 degrees round from the camera; the camera goes 90 degrees round after it
    viewer.camera = 90;
    viewer.follow();
    assert.deepEqual(viewer.turned(), [[{ id: 'key', azimuth: 45, elevation: 55 }]]);
    assert.equal(viewer.frame(), 0, 'The light stays on the model');
    viewer.follow();
    assert.equal(viewer.turned().length, 1, 'Reported once');

    // Set straight at the camera, as seen from it now: the camera's side is +x
    const shown = lightsOf(viewer);
    shown[1].azimuth = 0;
    shown[1].elevation = 0;
    viewer.change({ mode: 'model', lights: shown });
    const d = viewer.placed.lights[1].direction;
    close(d.x, 1, 'Towards the camera');
    close(d.z, 0, 'Towards the camera');
    close(viewer.placed.lights[1].azimuth, 90, 'Kept in the default view\'s terms, for model-viewer');
});

test('controller: fixed to the viewer, the lights stay put in the view, so nothing is reported', () => {
    const viewer = fakeViewer({ controls: true, lights: PRESET, mode: 'viewer' });
    viewer.camera = 120;
    viewer.follow();
    assert.deepEqual(viewer.turned(), []);

    // Switched to the model, the lights are where they were in the view; the camera then turns away
    viewer.change({ mode: 'model', lights: lightsOf(viewer) });
    assert.deepEqual(viewer.turned(), [], 'No jump at the switch');
    viewer.camera = 150;
    viewer.follow();
    assert.deepEqual(viewer.turned(), [[{ id: 'key', azimuth: 105, elevation: 55 }]]);
});

test('controller: Reset reports where the lights are seen from, wherever the camera is', () => {
    const viewer = fakeViewer({ controls: true, lights: PRESET });
    const initial = lightsOf(viewer);
    viewer.camera = -45;
    viewer.change({ reset: true, mode: 'model', lights: initial });
    assert.deepEqual(viewer.turned(), [[{ id: 'key', azimuth: 180, elevation: 55 }]]);
    assert.deepEqual(viewer.placed.lights[1].direction, { x: 1, y: 2, z: -1 }, 'Back where it started');
});

test('controller: seen from above, a low light is below the view\'s level, and can be set there', () => {
    // The fake's turns are about the up axis only, so tip the view by giving the light from below
    const viewer = fakeViewer({ controls: true, lights: [
        { id: 'low', kind: 'light', color: '#ffffff', strength: 1, direction: { x: 0, y: -1, z: 1 } }
    ] });
    assert.equal(lightsOf(viewer)[0].elevation, -45, 'Reported to start below level, where it is');
    viewer.camera = 90;
    viewer.follow();
    assert.deepEqual(viewer.turned(), [[{ id: 'low', azimuth: -90, elevation: -45 }]], 'Still below level');
    const shown = lightsOf(viewer);
    shown[0].azimuth = -90;
    shown[0].elevation = -30;
    viewer.change({ mode: 'model', lights: shown });
    close(viewer.placed.lights[0].direction.y, -0.5, 'Set below level');
});

test('controller: a light below the model keeps its height when only its direction changes', () => {
    // As the Babylon.js point preset under a model centred well above it
    const viewer = fakeViewer({ controls: true, mode: 'viewer', lights: [
        { id: 'point', kind: 'point', color: '#ffffff', strength: 1, direction: { x: 0, y: -1, z: 1 } }
    ] });
    const shown = lightsOf(viewer);
    assert.equal(shown[0].elevation, -45);
    shown[0].azimuth = 30;
    viewer.change({ mode: 'viewer', lights: shown });
    close(viewer.placed.lights[0].direction.y, -Math.SQRT1_2, 'Still 45 degrees below level');
});

test('controller: a direction shown either way round, or overhead, is not reported as turned', () => {
    const viewer = fakeViewer({ controls: true, lights: PRESET });
    const shown = lightsOf(viewer);
    shown[1].azimuth = 180;
    viewer.change({ mode: 'model', lights: shown });
    viewer.camera = 1e-9;   // A turn too small to show, which can come out at -180
    viewer.follow();
    assert.deepEqual(viewer.turned(), []);

    shown[1].azimuth = 30;
    shown[1].elevation = 90;
    viewer.change({ mode: 'model', lights: shown });
    viewer.camera = 60;
    viewer.follow();
    assert.deepEqual(viewer.turned(), [], 'Overhead, the direction round stays as set');
});

test('model-viewer: auto-rotate turns the model, and the lights fixed to it turn with it', () => {
    const { THREE, listeners, turn, spin } = modelViewerHarness({ theta: 0, phi: 75 });
    const yaw = (degrees) => new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), degrees * Math.PI / 180);
    spin(30);
    close(Math.abs(turn().dot(yaw(30))), 1, 'fixed to the model: the environment turns as the model');

    // Fixed to the viewer from here, the lights stay put as the model turns on
    listeners['threedviewer:lighting']({ detail: { mode: 'viewer', lights: [] } });
    const atSwitch = turn();
    spin(75);
    close(Math.abs(turn().dot(atSwitch)), 1, 'fixed to the viewer: the environment stays put');

    // And back to the model: from where they were, turning with it again
    listeners['threedviewer:lighting']({ detail: { mode: 'model', lights: [] } });
    close(Math.abs(turn().dot(atSwitch)), 1, 'no jump at the switch');
    spin(105);
    close(Math.abs(turn().dot(yaw(30).multiply(atSwitch))), 1, 'then turning with the model');
});

test('model-viewer: with the panel open, the directions shown follow the model round as it auto-rotates', () => {
    const { listeners, events, spin } = modelViewerHarness({ theta: 0, phi: 75 });
    listeners['threedviewer:lighting']({ detail: { mode: 'model', lights: [
        { id: 'environment', kind: 'environment', strength: 1, azimuth: 0, elevation: 30 }
    ] } });
    listeners['threedviewer:lighting-panel']({ detail: { open: true } });
    events.length = 0;
    spin(40);
    const turned = events.filter((e) => e.type === 'threedviewer:lighting-turned').pop();
    assert.ok(turned, 'reported');
    assert.equal(turned.detail.lights[0].azimuth, 40, 'the light has turned 40 degrees to the right with the model');
    assert.equal(turned.detail.lights[0].elevation, 30);
});

test('shadowShown: unless lights shine and none from above', () => {
    const front = { x: 0, z: 1 };
    const light = (elevation, strength = 1) => ({ strength, direction: lighting.direction(30, elevation, front, false) });
    assert.equal(lighting.shadowShown([light(45)]), true);
    assert.equal(lighting.shadowShown([light(-30), light(-60)]), false, 'every light below');
    assert.equal(lighting.shadowShown([light(0), light(-10)]), false, 'level does not count as above');
    assert.equal(lighting.shadowShown([light(1)]), true, 'just above');
    assert.equal(lighting.shadowShown([light(60, 0), light(-20)]), false, 'the light above has no strength');
    assert.equal(lighting.shadowShown([light(-30), light(10)]), true, 'one of two above');
    assert.equal(lighting.shadowShown([{ strength: 1 }, light(-30)]), false, 'the ambient light counts neither way');
    assert.equal(lighting.shadowShown([{ strength: 1 }, light(-30, 0)]), true, 'none shining: ambient only');
    assert.equal(lighting.shadowShown([]), true);
});

test('shadowShown: once turned, a light above can end up below and one below above', () => {
    // A light 20 degrees up, in front, seen from a camera tipped 50 degrees to look down: turned the same
    // way, it now points below level. The other way round, a light 30 degrees below rises above.
    const front = { x: 0, z: 1 };
    const tip = (degrees) => (v) => {
        const a = degrees * Math.PI / 180;
        return v.y * Math.cos(a) - v.z * Math.sin(a);
    };
    const up = { strength: 1, direction: lighting.direction(0, 20, front, false) };
    const down = { strength: 1, direction: lighting.direction(0, -30, front, false) };
    assert.equal(lighting.shadowShown([up], tip(50)), false);
    assert.equal(lighting.shadowShown([down], tip(-50)), true);
});

test('shadowShown: a light counts as above only over the height given', () => {
    const at = (y) => ({ strength: 1, direction: { x: 0, y, z: Math.sqrt(1 - y * y) } });
    assert.equal(lighting.shadowShown([at(-0.5)], null, -0.6), true, 'over it');
    assert.equal(lighting.shadowShown([at(-0.7)], null, -0.6), false, 'under it');
    assert.equal(lighting.shadowShown([at(-0.5)]), false, 'level by default');
});

/** A rig for data-lights: ambient, and one light per [azimuth, elevation, strength] */
const rigData = (...lights) => JSON.stringify({
    ambient: { color: '#ffffff', strength: 0.3 },
    lights: lights.map(([azimuth, elevation, strength = 1]) => ({ color: '#ffffff', strength, azimuth, elevation }))
});

test('model-viewer: the shadow is hidden while every light is below, without showing a baked shadow', () => {
    const { scene, baked } = modelViewerHarness({ theta: 0, phi: 75 }, false,
        { dataset: { lights: rigData([30, -30], [-60, -60]) } });
    assert.equal(scene.shadow.intensity, 0, 'the shadow is hidden');
    assert.equal(baked.visible, false, 'a shadow baked into the model stays hidden');
    assert.equal(scene.shadowIntensity, 0.3, 'its strength as configured');

    // model-viewer sets the strength again as a model loads, and as AR starts and ends
    scene.setShadowIntensity(0.3);
    assert.equal(scene.shadow.intensity, 0, 'still hidden');
});

test('model-viewer: the shadow changes once the repainted lighting is shown, not before', (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const { scene, baked, drag, show } = modelViewerHarness({ theta: 0, phi: 75 }, false,
        { dataset: { lights: rigData([30, -5]) } });
    assert.equal(scene.shadow.intensity, 0, 'hidden while the light is below');

    // A light dragged from below to above the model: the old environment is still shown
    drag(5);
    assert.equal(scene.shadow.intensity, 0, 'still hidden before the repaint');
    // Without model-viewer's cache, the repaint waits for the controls to pause
    t.mock.timers.tick(250);
    assert.equal(scene.shadow.intensity, 0, 'still hidden while the repaint loads');
    // The first environment, from before the model loaded, is shown; the repaint loads after it
    show();
    assert.equal(scene.shadow.intensity, 0, 'still hidden under the old lighting');
    show();
    assert.equal(scene.shadow.intensity, 0.3, 'shown with the repainted lighting, as configured');
    assert.equal(baked.visible, false);
});

test('model-viewer: with its cache reachable, the shadow changes once the repainted lighting is shown', (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const { scene, drag, show, load, frame } = modelViewerHarness({ theta: 0, phi: 75 }, false,
        { cache: true, dataset: { lights: rigData([30, -5]) } });
    // model-viewer starts loading the first environment once on screen; watch() polls for it
    t.mock.timers.tick(1000);
    load();
    t.mock.timers.tick(250);
    show();
    assert.equal(scene.shadow.intensity, 0, 'hidden while the light is below');

    drag(5);
    assert.equal(scene.shadow.intensity, 0, 'still hidden, with the repaint waiting for a frame');
    frame();
    t.mock.timers.tick(1000);
    assert.equal(scene.shadow.intensity, 0, 'still hidden, with the repaint yet to load');
    load();
    t.mock.timers.tick(250);
    assert.equal(scene.shadow.intensity, 0, 'still hidden while it loads');
    show();
    assert.equal(scene.shadow.intensity, 0.3, 'shown with the repainted lighting');
});

test('model-viewer: fixed to the viewer, the shadow turns with the camera while a repaint is on its way', (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const { scene, listeners, move, load, show, frame } = modelViewerHarness({ theta: 0, phi: 75 }, false,
        { cache: true, dataset: { lights: rigData([180, 20]), lightingMode: 'viewer' } });
    load();
    t.mock.timers.tick(250);
    show();
    assert.equal(scene.shadow.intensity, 0.3, '20 degrees up in the default view');

    // Brighter, in the same direction: repainted on the next frame
    listeners['threedviewer:lighting']({ detail: { mode: 'viewer', lights: [{ id: 'light1', strength: 2 }] } });
    move({ theta: 0, phi: 30 });
    listeners['camera-change']();
    assert.equal(scene.shadow.intensity, 0, 'hidden at once, as the environment on screen turns down');
    frame();
    move({ theta: 0, phi: 90 });
    listeners['camera-change']();
    assert.equal(scene.shadow.intensity, 0.3, 'and shown again while the repaint loads');
});

test('model-viewer: during a long drag, the shadow changes with each repainted lighting shown', (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const { scene, drag, show, load, frame } = modelViewerHarness({ theta: 0, phi: 75 }, false,
        { cache: true, dataset: { lights: rigData([30, -5]) } });
    load();
    t.mock.timers.tick(250);
    show();

    drag(5);
    frame();
    load();
    t.mock.timers.tick(250);
    // Dragged on while the lighting from above loads: this repaint waits for it
    drag(-5);
    frame();
    show();
    assert.equal(scene.shadow.intensity, 0.3, 'shown with the lighting from above, while the next waits');
    load();
    t.mock.timers.tick(250);
    show();
    assert.equal(scene.shadow.intensity, 0, 'hidden with the lighting from below');
});

test('model-viewer: a repaint that fails to load shows the shadow, as model-viewer then shows no environment', async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const { scene, drag, show, load, frame, viewer, revoked } = modelViewerHarness({ theta: 0, phi: 75 }, false,
        { cache: true, dataset: { lights: rigData([30, -5]) } });
    load();
    t.mock.timers.tick(250);
    show();
    const shown = viewer.environmentImage.replace(/#\.hdr$/, '');
    assert.equal(scene.shadow.intensity, 0, 'hidden while the light is below');

    drag(5);
    frame();
    const repaint = load();
    const failed = viewer.environmentImage.replace(/#\.hdr$/, '');
    t.mock.timers.tick(250);
    // model-viewer then clears the environment: setEnvironmentAndSkybox(null, null)
    repaint.fail();
    await new Promise(setImmediate);
    t.mock.timers.tick(1);
    await new Promise(setImmediate);
    assert.equal(scene.shadow.intensity, 0.3, 'shown, as no light shines');
    assert.deepEqual(revoked.slice().sort(), [shown, failed].sort(), 'both released, as neither is shown');
});

test('model-viewer: a repaint that fails while model-viewer keeps its environment leaves that shown', async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const { scene, drag, show, load, frame, viewer, revoked } = modelViewerHarness({ theta: 0, phi: 75 }, false,
        { cache: true, dataset: { lights: rigData([30, -5]) } });
    load();
    t.mock.timers.tick(250);
    show();
    assert.equal(scene.shadow.intensity, 0, 'hidden while the light is below');

    drag(5);
    frame();
    const repaint = load();
    const failed = viewer.environmentImage.replace(/#\.hdr$/, '');
    t.mock.timers.tick(250);
    // Not an Error: model-viewer leaves its environment as it was
    repaint.fail(false);
    await new Promise(setImmediate);
    t.mock.timers.tick(1);
    await new Promise(setImmediate);
    assert.equal(scene.shadow.intensity, 0, 'still hidden under the lighting shown');
    assert.deepEqual(revoked, [failed], 'only the failed repaint is released');
});

test('model-viewer: without its cache, a repaint waits however long for the lighting shown, and the shadow too', (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const { scene, drag } = modelViewerHarness({ theta: 0, phi: 75 }, false,
        { dataset: { lights: rigData([30, -5]) } });
    drag(5);
    // Waiting for the first environment, however long it takes
    t.mock.timers.tick(250);
    t.mock.timers.tick(10000);
    t.mock.timers.tick(10000);
    assert.equal(scene.shadow.intensity, 0, 'still hidden, as no lighting from above has been shown');
});

test('model-viewer: without its cache, a repaint slow to load still changes the shadow once shown', (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const { scene, drag, show } = modelViewerHarness({ theta: 0, phi: 75 }, false,
        { dataset: { lights: rigData([30, -5]) } });
    show();
    drag(5);
    t.mock.timers.tick(250);
    t.mock.timers.tick(10000);
    show();
    assert.equal(scene.shadow.intensity, 0.3, 'shown with the repainted lighting');
});

test('model-viewer: without its cache, a repaint is not given up on, so two never load at once', (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const { scene, drag, show, viewer, revoked } = modelViewerHarness({ theta: 0, phi: 75 }, false,
        { dataset: { lights: rigData([30, -5]) } });
    show();
    drag(5);
    t.mock.timers.tick(250);
    const slow = viewer.environmentImage;
    t.mock.timers.tick(10000);
    drag(-10);
    t.mock.timers.tick(250);
    assert.equal(viewer.environmentImage, slow, 'the next repaint waits for the slow one');
    assert.deepEqual(revoked, []);

    // The slow one is shown at last, then the one that waited
    show();
    assert.equal(scene.shadow.intensity, 0.3, 'shown with the lighting from above');
    assert.deepEqual(revoked, ['blob:rig1'], 'only the environment it replaces is released');
    show();
    assert.equal(scene.shadow.intensity, 0, 'hidden with the lighting from below');
    assert.deepEqual(revoked, ['blob:rig1', 'blob:rig2']);
});

test('model-viewer: without its cache, every environment replaced is released', (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const { drag, show, revoked, created } = modelViewerHarness({ theta: 0, phi: 75 }, false,
        { dataset: { lights: rigData([30, -5]) } });
    show();
    for (let i = 0; i < 3; i++) {
        // A slow repaint, then another before it is shown
        drag(5 + i);
        t.mock.timers.tick(250);
        t.mock.timers.tick(10000);
        drag(-5 - i);
        t.mock.timers.tick(250);
        show();
        show();
    }
    assert.equal(created() - revoked.length, 1, 'only the environment shown is kept');
});

test('model-viewer: the rig waiting is painted even if switching the shadow throws', (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const { scene, viewer, drag, show, load, frame } = modelViewerHarness({ theta: 0, phi: 75 }, false,
        { cache: true, dataset: { lights: rigData([30, -5]) } });
    load();
    t.mock.timers.tick(250);
    show();
    drag(5);
    frame();
    load();
    drag(-10);
    frame();
    const loading = viewer.environmentImage;
    scene.setShadowIntensity = () => { throw new Error('Broken'); };
    assert.throws(show, /Broken/);
    assert.notEqual(viewer.environmentImage, loading, 'the rig waiting is painted');
});

test('model-viewer: a baked shadow shows again where setShadowIntensity() does not show it', (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const { baked, drag, show } = modelViewerHarness({ theta: 0, phi: 75 }, false, {
        strength: 0, dataset: { lights: rigData([30, -30]) },
        // As a model-viewer that sets the baked shadows only as it frames the model
        setUp: (scene) => {
            scene.setShadowIntensity = function (t) {
                this.shadowIntensity = t;
            };
        }
    });
    assert.equal(baked.visible, false, 'hidden while the light is below');
    drag(40);
    t.mock.timers.tick(250);
    show();
    show();
    assert.equal(baked.visible, true, 'shown with the lighting from above');
});

test('model-viewer: fixed to the viewer, a repaint shown after a camera move is turned by the frame', (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const { scene, listeners, move, load, show, frame } = modelViewerHarness({ theta: 0, phi: 75 }, false,
        { cache: true, dataset: { lights: rigData([180, 20, 0]), lightingMode: 'viewer' } });
    load();
    t.mock.timers.tick(250);
    show();
    // Looking down turns the light behind the model 45 degrees down, but it does not shine yet
    move({ theta: 0, phi: 30 });
    listeners['camera-change']();
    assert.equal(scene.shadow.intensity, 0.3, 'no light shines');

    listeners['threedviewer:lighting']({ detail: { mode: 'viewer', lights: [{ id: 'light1', strength: 1 }] } });
    frame();
    load();
    t.mock.timers.tick(250);
    assert.equal(scene.shadow.intensity, 0.3, 'still no light on screen');
    show();
    assert.equal(scene.shadow.intensity, 0, 'hidden, as the frame turns the light below');
});

test('model-viewer: a light a hair above level is painted level once repainted, and the shadow follows', (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const { scene, listeners, show } = modelViewerHarness({ theta: 0, phi: 75 }, false,
        { dataset: { lights: rigData([30, 0.3]) } });
    assert.equal(scene.shadow.intensity, 0.3, 'painted from data-lights, 0.3 degrees up');
    show();
    // Brighter: repainted from the angles the controls show, in whole degrees
    listeners['threedviewer:lighting']({ detail: { mode: 'model', lights: [{ id: 'light1', strength: 2 }] } });
    t.mock.timers.tick(250);
    show();
    assert.equal(scene.shadow.intensity, 0, 'hidden, as the light painted is level');
});

test('model-viewer: at strength 0, a shadow baked into the model is hidden while every light is below', (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const { scene, baked, listeners, show } = modelViewerHarness({ theta: 0, phi: 75 }, false,
        { strength: 0, dataset: { lights: rigData([30, -30], [-60, -60]) } });
    assert.equal(scene.shadow, null, 'model-viewer makes no shadow of its own at 0');
    assert.equal(baked.visible, false, 'the baked shadow is hidden');

    // model-viewer shows it again as it frames the model
    scene.setBakedShadowVisibility(false);
    scene.setBakedShadowVisibility();
    assert.equal(baked.visible, false, 'still hidden once framed');

    listeners['threedviewer:lighting']({ detail: { mode: 'model', lights: [
        { id: 'light1', azimuth: 30, elevation: 40 }
    ] } });
    // Once the repainted lighting is shown, after the first environment
    t.mock.timers.tick(250);
    show();
    show();
    assert.equal(baked.visible, true, 'shown again with a light above');
    assert.equal(scene.shadow, null);
});

test('model-viewer: at strength 0, with a light above, a shadow baked into the model shows', () => {
    const { baked } = modelViewerHarness({ theta: 0, phi: 75 }, false,
        { strength: 0, dataset: { lights: rigData([30, -30], [-60, 45]) } });
    assert.equal(baked.visible, true);
});

test('model-viewer: before the model loads, the shadow is hidden as soon as it exists', () => {
    const { scene, baked, listeners } = modelViewerHarness({ theta: 0, phi: 75 }, false,
        { unloaded: true, dataset: { lights: rigData([30, -30], [-60, -60]) } });
    assert.equal(scene.shadow, null, 'no shadow yet');

    // model-viewer creates its shadow as the model loads, before its load event
    scene._currentGLTF = {};
    scene.setShadowIntensity(0.3);
    assert.equal(scene.shadow.intensity, 0, 'hidden from its first frame');
    assert.equal(baked.visible, false);
    listeners.load();
    assert.equal(scene.shadow.intensity, 0, 'still hidden once loaded');
});

test('model-viewer: at strength 0, a baked shadow hidden before the model loads shows once a light rises above', (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const { scene, baked, listeners, drag, show } = modelViewerHarness({ theta: 0, phi: 75 }, false,
        { unloaded: true, strength: 0, dataset: { lights: rigData([30, -30]) } });
    // The model loads: model-viewer sets the shadow's strength, then frames the model
    scene._currentGLTF = {};
    scene.setShadowIntensity(0);
    scene.setBakedShadowVisibility(false);
    scene.setBakedShadowVisibility();
    listeners.load();
    assert.equal(baked.visible, false, 'hidden while the light is below');

    drag(40);
    t.mock.timers.tick(250);
    show();
    show();
    assert.equal(baked.visible, true, 'shown with the lighting from above');
});

test('model-viewer: with a light above, the shadow is left as configured', () => {
    const { scene } = modelViewerHarness({ theta: 0, phi: 75 }, false,
        { dataset: { lights: rigData([30, -30], [-60, 45]) } });
    assert.equal(scene.shadow.intensity, 0.3);
});

test('model-viewer: a scene whose shadow strength it cannot read again is left alone', () => {
    let original;
    const { scene, listeners } = modelViewerHarness({ theta: 0, phi: 75 }, false, {
        dataset: { lights: rigData([30, -30]) },
        // As if an update renamed the private shadowIntensity
        setUp: (scene) => {
            const setShadowIntensity = scene.setShadowIntensity;
            delete scene.shadowIntensity;
            original = scene.setShadowIntensity = function (t) {
                setShadowIntensity.call(this, t);
                delete this.shadowIntensity;
            };
        }
    });
    assert.equal(scene.setShadowIntensity, original, 'not wrapped');
    assert.equal(scene.shadow.intensity, 0.3, 'the shadow is left as configured');
    listeners['threedviewer:lighting']({ detail: { mode: 'model', lights: [
        { id: 'light1', azimuth: 30, elevation: 40 }
    ] } });
    assert.equal(scene.shadow.intensity, 0.3, 'never hidden for good');
});

test('model-viewer: the scene is fetched once per viewer', () => {
    let registered = 0;
    modelViewerHarness({ theta: 0, phi: 75 }, false, {
        dataset: { lights: rigData([30, -30]) },
        setUp: (scene, viewer) => {
            const register = viewer.registerEffectComposer;
            viewer.registerEffectComposer = (composer) => {
                registered++;
                register(composer);
            };
        }
    });
    assert.equal(registered, 1);
});

test('model-viewer: fixed to the viewer, looking down drops a light behind the model below it', () => {
    const { scene, listeners, move } = modelViewerHarness({ theta: 0, phi: 75 }, false,
        { dataset: { lights: rigData([180, 20]), lightingMode: 'viewer' } });
    assert.equal(scene.shadow.intensity, 0.3, '20 degrees up in the default view');
    move({ theta: 0, phi: 30 });
    listeners['camera-change']();
    assert.equal(scene.shadow.intensity, 0, 'turned 45 degrees down with the camera');
    move({ theta: 0, phi: 90 });
    listeners['camera-change']();
    assert.equal(scene.shadow.intensity, 0.3, 'and up again');
});

test('model-viewer: at brightness 0 no light shines, so the shadow stays, with or without the controls', () => {
    for (const lightingControls of ['true', 'false']) {
        const { scene } = modelViewerHarness({ theta: 0, phi: 75 }, false,
            { exposure: 0, dataset: { lights: rigData([30, -30]), lightingControls } });
        assert.equal(scene.shadow.intensity, 0.3, `controls ${lightingControls}`);
    }
});

test('model-viewer: its own environment moved below -74 degrees by the controls hides the shadow', () => {
    const { scene, listeners } = modelViewerHarness({ theta: 0, phi: 75 }, false);
    assert.equal(scene.shadow.intensity, 0.3, 'overhead to start with');
    const environment = (elevation) => listeners['threedviewer:lighting']({ detail: { mode: 'model', lights: [
        { id: 'environment', kind: 'environment', strength: 1, azimuth: 0, elevation }
    ] } });
    environment(-20);
    assert.equal(scene.shadow.intensity, 0.3, 'its side panels, 16-39 degrees up, still light the model from above');
    environment(-73);
    assert.equal(scene.shadow.intensity, 0.3, 'its lowest panel can still be above level');
    environment(-74);
    assert.equal(scene.shadow.intensity, 0.3, 'only below -74 degrees');
    environment(-75);
    assert.equal(scene.shadow.intensity, 0, 'every panel at or below level');
    environment(10);
    assert.equal(scene.shadow.intensity, 0.3);
});

/* model-viewer-lighting.js: the switches it gives model-viewer's scene, its environments and the page */

const modelViewerSource = readFileSync(join(__dirname, '../asset/js/model-viewer-lighting.js'), 'utf8');
// Run every microtask and timer callback already queued, as the browser would before the next task
const settle = () => new Promise(setImmediate);

test('model-viewer: without a scene to reach, a rig is still painted and nothing breaks', (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const warn = t.mock.method(console, 'warn', () => {});
    const { scene, viewer, drag, show, created } = modelViewerHarness({ theta: 0, phi: 75 }, false, {
        dataset: { lights: rigData([30, -30]) },
        setUp: (scene, viewer) => { delete viewer.registerEffectComposer; }
    });
    assert.equal(viewer.environmentImage, 'blob:rig1#.hdr');
    assert.equal(scene.shadow.intensity, 0.3, 'the shadow left as model-viewer has it');
    assert.equal(warn.mock.callCount(), 0, 'fixed to the model, nothing is missing');
    show();
    drag(40);
    t.mock.timers.tick(250);
    assert.equal(created(), 2, 'repainted');
});

test('model-viewer: fixed to the viewer, a scene that cannot turn its environment is warned about', (t) => {
    const missing = [
        ['no scene', (scene, viewer) => { delete viewer.registerEffectComposer; }],
        ['no environmentRotation', (scene) => { delete scene.environmentRotation; }],
        ['no quaternion', (scene) => { delete scene.quaternion; }],
        ['no position', (scene) => { delete scene.position; }]
    ];
    for (const [name, setUp] of missing) {
        for (const lightingMode of ['viewer', 'model']) {
            const warn = t.mock.method(console, 'warn', () => {});
            const { listeners } = modelViewerHarness({ theta: 0, phi: 75 }, true,
                { dataset: { lightingMode }, setUp });
            assert.equal(warn.mock.callCount(), lightingMode === 'viewer' ? 1 : 0, `${name}, ${lightingMode}`);
            if (lightingMode === 'viewer') {
                assert.match(warn.mock.calls[0].arguments[0], /viewer-fixed lighting is not supported/);
            }
            assert.doesNotThrow(() => listeners['threedviewer:lighting']({ detail: { mode: 'viewer', lights: [
                { id: 'environment', strength: 0.5 }
            ] } }), `${name}: still changed by the controls`);
            warn.mock.restore();
        }
    }
    const warn = t.mock.method(console, 'warn', () => {});
    modelViewerHarness({ theta: 0, phi: 75 }, true, { dataset: { lightingMode: 'viewer' } });
    assert.equal(warn.mock.callCount(), 0, 'a scene that can turn it');
});

test('model-viewer: without turning, its own environment is shown with its strength only', () => {
    const { viewer, listeners } = modelViewerHarness({ theta: 0, phi: 75 }, false,
        { exposure: 0.8, setUp: (scene) => { delete scene.environmentRotation; } });
    assert.deepEqual(JSON.parse(JSON.stringify(viewer.threedviewerLighting.lights)), [
        { id: 'environment', kind: 'environment', strength: 0.8 }
    ]);
    listeners['threedviewer:lighting']({ detail: { mode: 'model', lights: [{ id: 'environment', strength: 1.5 }] } });
    assert.equal(viewer.exposure, 1.5, 'its strength is the exposure');
});

test('model-viewer: its own environment is shown overhead, and its strength set as the exposure', () => {
    const { viewer, listeners } = modelViewerHarness({ theta: 0, phi: 75 }, false, { exposure: 0.8 });
    const [environment] = viewer.threedviewerLighting.lights;
    assert.equal(environment.id, 'environment');
    assert.equal(environment.kind, 'environment');
    assert.equal(environment.strength, 0.8);
    assert.equal(environment.elevation, 90, 'its overhead light, untouched');
    listeners['threedviewer:lighting']({ detail: { mode: 'model', lights: [{ id: 'environment', strength: 0.4 }] } });
    assert.equal(viewer.exposure, 0.4);
});

test('model-viewer: a rig\'s lights are shown as data-lights gives them, round from the default view', () => {
    const data = JSON.stringify({
        ambient: { color: '#ff0000', strength: 0.3 },
        lights: [{ color: '#00ff00', strength: 1, azimuth: 30, elevation: -30 },
            { color: '#0000ff', strength: 2, azimuth: -120, elevation: 60 }]
    });
    for (const theta of [0, 50, -120]) {
        const { viewer } = modelViewerHarness({ theta, phi: 75 }, false, { dataset: { lights: data } });
        assert.deepEqual(JSON.parse(JSON.stringify(viewer.threedviewerLighting.lights)), [
            { id: 'ambient', kind: 'ambient', color: '#ff0000', strength: 0.3 },
            { id: 'light1', kind: 'light', color: '#00ff00', strength: 1, azimuth: 30, elevation: -30 },
            { id: 'light2', kind: 'light', color: '#0000ff', strength: 2, azimuth: -120, elevation: 60 }
        ], `camera at theta ${theta}`);
    }
});

test('model-viewer: with the controls, the brightness is folded into the strengths shown', () => {
    const data = JSON.stringify({ ambient: { color: '#ffffff', strength: 0.3 },
        lights: [{ color: '#ffffff', strength: 1.2, azimuth: 30, elevation: 40 }] });
    const { viewer } = modelViewerHarness({ theta: 0, phi: 75 }, false, { exposure: 2, dataset: { lights: data } });
    assert.equal(viewer.exposure, 1, 'the brightness is in the lights now');
    const [ambient, light] = viewer.threedviewerLighting.lights;
    assert.equal(ambient.strength, 0.6);
    assert.equal(light.strength, 2.4);

    const without = modelViewerHarness({ theta: 0, phi: 75 }, false,
        { exposure: 2, dataset: { lights: data, lightingControls: 'false' } }).viewer;
    assert.equal(without.exposure, 2, 'without the controls, the brightness stays the exposure');
});

test('model-viewer: a scene without the shadow switches it needs is left alone', () => {
    let original;
    const { scene } = modelViewerHarness({ theta: 0, phi: 75 }, false, {
        dataset: { lights: rigData([30, -30]) },
        setUp: (scene) => { delete scene.setShadowIntensity; }
    });
    assert.equal(scene.setShadowIntensity, undefined, 'not given one');
    assert.equal(scene.shadow.intensity, 0.3, 'no setShadowIntensity(): the shadow could never be shown again');

    const shadowless = modelViewerHarness({ theta: 0, phi: 75 }, false, {
        dataset: { lights: rigData([30, -30]) },
        setUp: (scene) => {
            scene.shadow = { intensity: 0.3 };
            original = scene.setShadowIntensity;
        }
    }).scene;
    assert.equal(shadowless.setShadowIntensity, original, 'a shadow without setIntensity(): not wrapped');
    assert.equal(shadowless.shadow.intensity, 0.3);
});

test('model-viewer: without setBakedShadowVisibility(), the baked shadows are left as model-viewer has them', (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const { scene, drag, show } = modelViewerHarness({ theta: 0, phi: 75 }, false, {
        dataset: { lights: rigData([30, -30]) },
        setUp: (scene) => {
            delete scene.setBakedShadowVisibility;
            // As a model-viewer with no baked shadows to switch
            const setShadowIntensity = scene.setShadowIntensity;
            scene.setShadowIntensity = function (t) {
                this.setBakedShadowVisibility = () => {};
                setShadowIntensity.call(this, t);
                delete this.setBakedShadowVisibility;
            };
        }
    });
    assert.equal(scene.setBakedShadowVisibility, undefined, 'not given one');
    assert.equal(scene.shadow.intensity, 0, 'the shadow is still hidden');
    show();
    drag(40);
    t.mock.timers.tick(250);
    assert.doesNotThrow(show);
    assert.equal(scene.shadow.intensity, 0.3, 'and shown again');
});

test('model-viewer: the shadow is switched only when it changes, by its own setIntensity() when hidden', (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    let calls = 0;
    const { scene, listeners, move, show, drag } = modelViewerHarness({ theta: 0, phi: 75 }, false, {
        dataset: { lights: rigData([180, 20]), lightingMode: 'viewer' },
        setUp: (scene) => {
            const setShadowIntensity = scene.setShadowIntensity;
            scene.setShadowIntensity = function (t) {
                calls++;
                setShadowIntensity.call(this, t);
            };
        }
    });
    assert.equal(calls, 0, 'shown as configured: nothing to do');
    move({ theta: 0, phi: 70 });
    listeners['camera-change']();
    assert.equal(calls, 0, 'still shown');
    move({ theta: 0, phi: 30 });
    listeners['camera-change']();
    assert.equal(scene.shadow.intensity, 0, 'hidden');
    assert.equal(calls, 0, 'by the shadow itself, not by setting its strength');
    move({ theta: 0, phi: 25 });
    listeners['camera-change']();
    assert.equal(calls, 0, 'still hidden');
    move({ theta: 0, phi: 90 });
    listeners['camera-change']();
    assert.equal(scene.shadow.intensity, 0.3);
    assert.equal(calls, 1, 'shown again with its strength as configured');
    show();
    drag(25, 'viewer');
    t.mock.timers.tick(250);
    show();
    assert.equal(calls, 1, 'a repaint that leaves it shown');
});

test('model-viewer: a shadow made later without setIntensity() does not break model-viewer', () => {
    const { scene, listeners } = modelViewerHarness({ theta: 0, phi: 75 }, false, {
        unloaded: true, dataset: { lights: rigData([30, -30]) },
        setUp: (scene) => {
            scene.setShadowIntensity = function (t) {
                this.shadowIntensity = t;
                if (this._currentGLTF && t > 0 && !this.shadow) {
                    this.shadow = { intensity: t };
                }
            };
        }
    });
    scene._currentGLTF = {};
    assert.doesNotThrow(() => scene.setShadowIntensity(0.3));
    assert.doesNotThrow(() => listeners.load());
});

test('model-viewer: each change of the lighting on screen asks model-viewer to render it', (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    let renders = 0;
    const counting = (scene) => { scene.queueRender = () => { renders++; }; };
    const unloaded = modelViewerHarness({ theta: 0, phi: 75 }, false,
        { unloaded: true, dataset: { lights: rigData([30, -30]) }, setUp: counting });
    assert.equal(unloaded.scene.shadow, null);
    assert.equal(renders, 1, 'the shadow hidden before the model loads');

    renders = 0;
    const { listeners, frame } = modelViewerHarness({ theta: 0, phi: 75 }, true, { setUp: counting });
    const before = renders;
    listeners['threedviewer:lighting']({ detail: { mode: 'model', lights: [
        { id: 'environment', azimuth: 0, elevation: 30 }
    ] } });
    assert.equal(renders, before + 1, 'the environment turned');
    frame();
    frame();
    assert.equal(renders, before + 1, 'nothing more while the turntable stays put');

    for (const setUp of [(scene) => { delete scene.queueRender; }]) {
        const { listeners, move } = modelViewerHarness({ theta: 0, phi: 75 }, false,
            { dataset: { lights: rigData([180, 20]), lightingMode: 'viewer' }, setUp });
        move({ theta: 0, phi: 30 });
        assert.doesNotThrow(() => listeners['camera-change'](), 'without queueRender()');
    }
});

test('model-viewer: the scene is reached by registering an effect composer, unregistered at once', () => {
    let unregistered = 0;
    let registered = 0;
    const { scene } = modelViewerHarness({ theta: 0, phi: 75 }, false, {
        dataset: { lights: rigData([30, -30]) },
        setUp: (scene, viewer) => {
            const register = viewer.registerEffectComposer;
            viewer.registerEffectComposer = (composer) => {
                assert.equal(unregistered, registered, 'one at a time');
                registered++;
                register(composer);
            };
            viewer.unregisterEffectComposer = () => { unregistered++; };
        }
    });
    assert.equal(unregistered, 1);
    assert.equal(scene.shadow.intensity, 0, 'and switched');
});

test('model-viewer: auto-rotate counts from the turn the model has when the lighting is set up', () => {
    const yaw = (THREE, degrees) => new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), degrees * Math.PI / 180);
    const { THREE, turn, spin } = modelViewerHarness({ theta: 0, phi: 75 }, true,
        { setUp: (scene, viewer) => { viewer.turntableRotation = 20 * Math.PI / 180; } });
    close(Math.abs(turn().dot(yaw(THREE, 0))), 1, 'unturned to start with');
    spin(50);
    close(Math.abs(turn().dot(yaw(THREE, 30))), 1, 'turned by 30 degrees since then');
    for (const start of [Infinity, NaN, '0.5', null]) {
        const { THREE, turn, spin } = modelViewerHarness({ theta: 0, phi: 75 }, true,
            { setUp: (scene, viewer) => { viewer.turntableRotation = start; } });
        spin(30);
        close(Math.abs(turn().dot(yaw(THREE, 30))), 1, `a turntable at ${start} counts as unturned`);
    }
    const { THREE: three, turn: turned, spin: spun, viewer } = modelViewerHarness({ theta: 0, phi: 75 }, true);
    spun(30);
    viewer.turntableRotation = Infinity;
    turned();
    spun(NaN);
    close(Math.abs(turned().dot(yaw(three, 0))), 1, 'an unreadable turn counts as none');
});

test('model-viewer: a rig is turned with the model only, its lights painted where they are', () => {
    const { THREE, turn, spin, scene } = modelViewerHarness({ theta: 40, phi: 75 }, true,
        { dataset: { lights: rigData([30, 40], [-100, -20]) } });
    for (const v of [scene.environmentRotation.x, scene.environmentRotation.y, scene.environmentRotation.z]) {
        close(v, 0, 'not turned in the default view');
    }
    spin(30);
    close(Math.abs(turn().dot(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI / 6))), 1,
        'turned as the model');
});

test('model-viewer: its own environment\'s light comes from any direction set round the view', () => {
    for (const [theta, azimuth, elevation] of [[50, 90, 30], [0, -135, 10], [-120, 45, 60], [20, 170, -40]]) {
        const { THREE, listeners, turn } = modelViewerHarness({ theta, phi: 75 });
        listeners['threedviewer:lighting']({ detail: { mode: 'model', lights: [
            { id: 'environment', kind: 'environment', strength: 1, azimuth, elevation }
        ] } });
        const overhead = new THREE.Vector3(0, 1, 0).applyQuaternion(turn());
        const t = theta * Math.PI / 180;
        const d = lighting.direction(azimuth, elevation, { x: Math.sin(t), z: Math.cos(t) }, false);
        close(overhead.distanceTo(new THREE.Vector3(d.x, d.y, d.z)), 0,
            `camera at theta ${theta}, light at ${azimuth}, ${elevation}`);
    }
});

test('model-viewer: a rig hides the loading bar, which would flash at each repaint', () => {
    for (const [lights, expected] of [[rigData([30, 40]), { '--progress-bar-height': '0px' }], [undefined, {}]]) {
        const properties = {};
        modelViewerHarness({ theta: 0, phi: 75 }, false, {
            dataset: lights ? { lights } : {},
            setUp: (scene, viewer) => {
                viewer.style = { setProperty: (name, value) => { properties[name] = value; } };
            }
        });
        assert.deepEqual(properties, expected);
    }
});

test('model-viewer: the camera is followed only while the controller wants it, by one listener', () => {
    const following = new Set();
    const { listeners, move } = modelViewerHarness({ theta: 0, phi: 75 }, false, {
        setUp: (scene, viewer) => {
            const add = viewer.addEventListener;
            viewer.addEventListener = (type, listener, options) => {
                if (type === 'camera-change') {
                    following.add(listener);
                }
                add(type, listener, options);
            };
            viewer.removeEventListener = (type, listener) => {
                if (type === 'camera-change') {
                    following.delete(listener);
                }
            };
        }
    });
    assert.equal(following.size, 0, 'fixed to the model with the panel closed');
    listeners['threedviewer:lighting-panel']({ detail: { open: true } });
    assert.equal(following.size, 1, 'open: to report the directions');
    listeners['threedviewer:lighting-panel']({ detail: { open: false } });
    assert.equal(following.size, 0, 'closed again');
    listeners['threedviewer:lighting']({ detail: { mode: 'viewer', lights: [] } });
    assert.equal(following.size, 1, 'fixed to the viewer');
    assert.ok(![...following].includes(null));
    listeners['threedviewer:lighting-panel']({ detail: { open: true } });
    listeners['threedviewer:lighting']({ detail: { mode: 'model', lights: [] } });
    assert.equal(following.size, 1, 'one at a time');
    move({ theta: 30, phi: 75 });
    listeners['camera-change']();
    listeners['threedviewer:lighting-panel']({ detail: { open: false } });
    assert.equal(following.size, 0);
});

test('model-viewer: without its cache, a repaint waits for the controls to pause, then paints once', (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const { drag, show, created } = modelViewerHarness({ theta: 0, phi: 75 }, false,
        { dataset: { lights: rigData([30, -5]) } });
    show();
    drag(5);
    t.mock.timers.tick(100);
    drag(6);
    t.mock.timers.tick(200);
    assert.equal(created(), 1, 'still moving 200 ms ago');
    t.mock.timers.tick(50);
    assert.equal(created(), 2, 'painted once paused');
    show();
    t.mock.timers.tick(1000);
    assert.equal(created(), 2, 'once only');
});

test('model-viewer: the ambient light is repainted as ambient, never as a light', (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const { scene, listeners, show } = modelViewerHarness({ theta: 0, phi: 75 }, false,
        { dataset: { lights: rigData([30, -40, 0]) } });
    assert.equal(scene.shadow.intensity, 0.3, 'no light shines');
    show();
    listeners['threedviewer:lighting']({ detail: { mode: 'model', lights: [{ id: 'ambient', strength: 0.8 }] } });
    t.mock.timers.tick(250);
    show();
    assert.equal(scene.shadow.intensity, 0.3, 'still none: the ambient light counts neither way');
});

/** model-viewer's cache, as the harness gives the viewer it, and a texture that records its release */
function cacheOf(viewer) {
    return viewer[Object.getOwnPropertySymbols(viewer)[0]].textureUtils.skyboxCache;
}

test('model-viewer: an environment replaced is freed from its cache, its texture disposed, then its URL revoked', async (t) => {
    for (const [name, image, disposed] of [
        ['a texture', (log) => Promise.resolve({ dispose: () => log.push('dispose') }), true],
        ['none', () => Promise.resolve(null), false],
        ['a failed load', () => Promise.reject(new Error('Failed')), false]
    ]) {
        t.mock.timers.enable({ apis: ['setTimeout'] });
        const { viewer, load, show, drag, frame, revoked } = modelViewerHarness({ theta: 0, phi: 75 }, false,
            { cache: true, dataset: { lights: rigData([30, -5]) } });
        const log = [];
        const cache = cacheOf(viewer);
        load();
        t.mock.timers.tick(250);
        show();
        const first = viewer.environmentImage;
        const loading = image(log);
        loading.catch(() => {});
        cache.set(first, loading);
        drag(5);
        frame();
        load();
        t.mock.timers.tick(250);
        revoked.push = function (url) {
            log.push('revoke ' + url);
            return Array.prototype.push.call(this, url);
        };
        show();
        assert.equal(cache.has(first), false, `${name}: no longer in the cache`);
        assert.equal(cache.has(viewer.environmentImage), true, `${name}: the one shown is kept`);
        await settle();
        assert.deepEqual(log, (disposed ? ['dispose'] : []).concat(['revoke blob:rig1']), name);
        t.mock.timers.reset();
    }
});

test('model-viewer: shown again, or another image shown, an environment painted is kept', () => {
    const { viewer, listeners, show, revoked, scene } = modelViewerHarness({ theta: 0, phi: 75 }, false,
        { dataset: { lights: rigData([30, -5]) } });
    show();
    show();
    assert.deepEqual(revoked, [], 'model-viewer telling again of the environment shown');
    const painted = viewer.environmentImage;
    viewer.environmentImage = 'https://example.org/studio.hdr';
    assert.doesNotThrow(() => listeners['environment-change']());
    viewer.environmentImage = painted;
    assert.deepEqual(revoked, [], 'not one this painted');
    assert.equal(scene.shadow.intensity, 0);
});

test('model-viewer: an environment shown before the model loads is taken as shown', (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const { scene, listeners, show, drag, revoked } = modelViewerHarness({ theta: 0, phi: 75 }, false,
        { unloaded: true, dataset: { lights: rigData([30, -30]) } });
    assert.doesNotThrow(show);
    scene._currentGLTF = {};
    scene.setShadowIntensity(0.3);
    listeners.load();
    assert.equal(scene.shadow.intensity, 0);
    drag(40);
    t.mock.timers.tick(250);
    show();
    assert.equal(scene.shadow.intensity, 0.3);
    assert.deepEqual(revoked, ['blob:rig1']);
});

test('model-viewer: fixed to the viewer, the shadow follows each light\'s height as the camera turns it', () => {
    const { THREE } = modelViewerHarness({ theta: 0, phi: 75 }, false);
    const q = (o) => new THREE.Quaternion().setFromEuler(new THREE.Euler(o.phi * Math.PI / 180,
        o.theta * Math.PI / 180, 0, 'YXZ'));
    let checked = 0;
    let seed = 7;
    const random = (min, max) => {
        seed = (seed * 16807) % 2147483647;
        return Math.round(min + (max - min) * (seed / 2147483647));
    };
    // A few viewers, each with one light and its camera moved round several times
    for (let viewers = 0; viewers < 6; viewers++) {
        const start = { theta: random(-180, 180), phi: random(20, 120) };
        const [azimuth, elevation] = [random(-180, 180), random(-80, 80)];
        const t = start.theta * Math.PI / 180;
        const d = lighting.direction(azimuth, elevation, { x: Math.sin(t), z: Math.cos(t) }, false);
        const { scene, listeners, move } = modelViewerHarness(start, false,
            { dataset: { lights: rigData([azimuth, elevation]), lightingMode: 'viewer' } });
        assert.equal(scene.shadow.intensity, d.y > 1e-6 ? 0.3 : 0, 'in the default view');
        for (let moves = 0; moves < 5; moves++) {
            const end = { theta: random(-180, 180), phi: random(20, 120) };
            const turned = new THREE.Vector3(d.x, d.y, d.z).applyQuaternion(q(end).multiply(q(start).inverse()));
            if (Math.abs(turned.y) < 0.05) {
                continue;
            }
            move(end);
            listeners['camera-change']();
            assert.equal(scene.shadow.intensity, turned.y > 0 ? 0.3 : 0,
                `light at ${azimuth}, ${elevation}, camera from ${JSON.stringify(start)} to ${JSON.stringify(end)}`);
            checked++;
        }
    }
    assert.ok(checked >= 20, `${checked} checked`);
});

/**
 * A page with model-viewer elements, model-viewer-lighting.js and, unless told not to,
 * lighting-rig.js loaded into it. Its document answers querySelectorAll() as a browser does for a
 * list of `model-viewer[data-…]` and `model-viewer[data-…="…"]`. The viewers have no scene to reach.
 */
function modelViewerPage(viewers, options = {}) {
    const page = { whenDefined: [], documentListeners: {}, blobs: [] };
    const attribute = (name) => name.replace(/-([a-z])/g, (m, c) => c.toUpperCase());
    const matches = (selector, viewer) => selector.split(', ').some((part) => {
        const match = /^model-viewer\[data-([a-z-]+)(?:="([^"]*)")?\]$/.exec(part);
        assert.ok(match, `a valid selector: ${part}`);
        const value = viewer.dataset[attribute(match[1])];
        return match[2] === undefined ? value !== undefined : value === match[2];
    });
    const context = {
        console, setTimeout, clearTimeout, requestAnimationFrame: () => 0,
        CustomEvent: class { constructor(type, init) { this.type = type; this.detail = init.detail; } },
        Blob: class { constructor(parts, init) { page.blobs.push({ parts, type: init && init.type }); } },
        URL: { createObjectURL: () => 'blob:page' + page.blobs.length, revokeObjectURL() {} },
        document: {
            readyState: options.readyState || 'complete',
            addEventListener: (type, listener) => { page.documentListeners[type] = listener; },
            querySelectorAll: (selector) => viewers.filter((viewer) => matches(selector, viewer))
        }
    };
    context.window = context;
    if (options.customElements !== false) {
        context.customElements = { whenDefined: (name) => {
            page.whenDefined.push(name);
            return { then: (go) => go() };
        } };
    }
    if (options.lighting !== false) {
        runInNewContext(source, context);
    }
    page.run = () => runInNewContext(modelViewerSource, context);
    page.run();
    return page;
}

/** A model-viewer element for modelViewerPage(), counting its attempts to reach its scene */
function pageViewer(dataset, properties = {}) {
    return Object.assign({
        dataset: Object.assign({ lightingMode: 'model' }, dataset),
        exposure: 1,
        loaded: true,
        registered: 0,
        loadOptions: null,
        style: { setProperty() {} },
        getCameraOrbit: () => ({ theta: 0, phi: 75 * Math.PI / 180 }),
        registerEffectComposer() { this.registered++; },
        unregisterEffectComposer() {},
        addEventListener(type, listener, options) {
            if (type === 'load') {
                this.loadOptions = options;
            }
        },
        dispatchEvent() {}
    }, properties);
}

test('model-viewer page: viewers with lighting to set up are attached once model-viewer is defined', () => {
    const fixed = pageViewer({ lightingMode: 'viewer' });
    const rig = pageViewer({ lights: rigData([30, 40]) });
    const controls = pageViewer({ lightingControls: 'true' });
    const plain = pageViewer({});
    const page = modelViewerPage([fixed, rig, controls, plain]);
    assert.deepEqual(page.whenDefined, ['model-viewer']);
    assert.deepEqual([fixed, rig, controls, plain].map((v) => v.dataset.lightingAttached),
        ['true', 'true', 'true', undefined]);
    assert.deepEqual([fixed, rig, controls, plain].map((v) => v.registered), [1, 1, 1, 0]);

    // The script loaded again, or run again for viewers added since
    page.run();
    assert.deepEqual([fixed, rig, controls].map((v) => v.registered), [1, 1, 1], 'each set up once');
});

test('model-viewer page: a viewer without controls, a rig or fixed lighting is left to model-viewer', () => {
    const viewer = pageViewer({ lightingControls: 'false', lightingMode: 'model', lights: '' });
    // Listed for its empty data-lights, which is no rig
    const page = modelViewerPage([viewer]);
    assert.equal(viewer.dataset.lightingAttached, 'true');
    assert.equal(page.blobs.length, 0);
    assert.equal(viewer.registered, 0, 'model-viewer keeps its own lighting');
});

test('model-viewer page: while the page is loading, the viewers are attached once its content is', () => {
    const viewer = pageViewer({ lightingMode: 'viewer' });
    const page = modelViewerPage([viewer], { readyState: 'loading' });
    assert.equal(viewer.registered, 0, 'not yet');
    assert.deepEqual(Object.keys(page.documentListeners), ['DOMContentLoaded']);
    page.documentListeners.DOMContentLoaded();
    assert.equal(viewer.registered, 1);

    const ready = modelViewerPage([pageViewer({ lightingMode: 'viewer' })], { readyState: 'interactive' });
    assert.deepEqual(Object.keys(ready.documentListeners), []);
});

test('model-viewer page: without custom elements, or without lighting-rig.js, nothing is set up', () => {
    const viewer = pageViewer({ lightingMode: 'viewer', lights: rigData([30, 40]), lightingControls: 'true' });
    assert.doesNotThrow(() => modelViewerPage([viewer], { customElements: false }));
    assert.equal(viewer.dataset.lightingAttached, undefined);

    let page;
    assert.doesNotThrow(() => { page = modelViewerPage([viewer], { lighting: false }); });
    assert.equal(viewer.registered, 0, 'no lighting to set up');
    assert.equal(page.blobs.length, 0);
});

test('model-viewer page: a rig is painted into a Radiance image, with the brightness only where the controls show it', () => {
    const data = JSON.stringify({ ambient: { color: '#ffffff', strength: 0.3 },
        lights: [{ color: '#ff8800', strength: 1.2, azimuth: 30, elevation: 40 }] });
    const painted = (rig) => Buffer.from(lighting.rgbe(lighting.environment(rig, { x: 0, z: 1 })));
    for (const lightingControls of ['true', 'false']) {
        const viewer = pageViewer({ lights: data, lightingControls }, { exposure: 2 });
        const page = modelViewerPage([viewer]);
        assert.equal(page.blobs.length, 1, `controls ${lightingControls}`);
        assert.equal(page.blobs[0].type, 'image/vnd.radiance');
        assert.equal(page.blobs[0].parts.length, 1);
        const rig = lighting.parse({ dataset: { lights: data } });
        if (lightingControls === 'true') {
            rig.ambient.strength *= 2;
            rig.lights[0].strength *= 2;
        }
        assert.ok(Buffer.from(page.blobs[0].parts[0]).equals(painted(rig)), `controls ${lightingControls}: as painted`);
        assert.equal(viewer.exposure, lightingControls === 'true' ? 1 : 2);
        assert.equal(viewer.environmentImage, 'blob:page1#.hdr');
    }
});

test('model-viewer page: before the model loads, the lighting is set up once, on its load', () => {
    const viewer = pageViewer({ lightingMode: 'viewer' }, { loaded: false });
    modelViewerPage([viewer]);
    assert.deepEqual(JSON.parse(JSON.stringify(viewer.loadOptions)), { once: true });
});

/* lighting-rig.js: values left blank or of the wrong type, and the controller's merging of changes */

test('parse and brightness: a blank value is missing, not 0', () => {
    for (const blank of ['', '   ', '\t']) {
        assert.equal(lighting.brightness(element({ lightBrightness: blank })), 1, `brightness ${JSON.stringify(blank)}`);
        const rig = lighting.parse(element({ lights: JSON.stringify({
            ambient: { color: '#ffffff', strength: blank },
            lights: [{ color: '#ffffff', strength: blank, azimuth: blank, elevation: blank }]
        }) }));
        assert.equal(rig.lights[0].elevation, 45, `elevation ${JSON.stringify(blank)}: the default`);
        assert.equal(rig.lights[0].azimuth, 0);
        assert.equal(rig.lights[0].strength, 0);
    }
    // Numbers given as strings, as the controls and data attributes give them, still count
    assert.equal(lighting.brightness(element({ lightBrightness: ' 2 ' })), 2);
    assert.equal(lighting.parse(element({ lights: JSON.stringify({ lights: [{ elevation: '-30' }] }) }))
        .lights[0].elevation, -30);
});

test('parse: a colour that is not a string of #rrggbb is white', () => {
    for (const color of [['#ff0000'], 0xff0000, null, true, { toString: () => '#ff0000' }, '#ff000', '#ff00000', 'ff0000', '#gg0000']) {
        const rig = lighting.parse(element({ lights: JSON.stringify({
            ambient: { color }, lights: [{ color }]
        }) }));
        assert.equal(rig.ambient.color, '#ffffff', `ambient ${JSON.stringify(color)}`);
        assert.equal(rig.lights[0].color, '#ffffff', `light ${JSON.stringify(color)}`);
    }
});

test('controller: a hemispheric light\'s ground colour is shown and changed like its colour', () => {
    const lights = [
        { id: 'hemispheric', kind: 'hemispheric', color: '#ffffff', groundColor: '#202020', strength: 0.7,
            direction: { x: 0, y: 1, z: 0 } },
        { id: 'key', kind: 'key', color: '#ffffff', strength: 1, direction: { x: 1, y: 2, z: -1 } }
    ];
    const viewer = fakeViewer({ controls: true, lights });
    const shown = lightsOf(viewer);
    assert.equal(shown[0].groundColor, '#202020');
    assert.equal('groundColor' in shown[1], false, 'only where the light has one');

    shown[0].groundColor = '#405060';
    shown[1].groundColor = '#ff0000';
    viewer.change({ mode: 'model', lights: shown });
    assert.equal(viewer.set.length, 1, 'only the light that has a ground colour changes');
    assert.equal(viewer.set[0].groundColor, '#405060');
    assert.equal(viewer.placed.lights[1].groundColor, undefined);
});

test('controller: a change for a light it does not have is ignored', () => {
    const viewer = fakeViewer({ controls: true, lights: PRESET });
    assert.doesNotThrow(() => viewer.change({ mode: 'model', lights: [
        { id: 'missing', strength: 2, azimuth: 10, elevation: 10 }
    ] }));
    assert.equal(viewer.set.length, 0);
    assert.deepEqual(viewer.placed.lights.map((l) => l.strength), [0.6, 0.8333]);
});

test('controller: a light behind, turned a hair either way, is still shown at 180', () => {
    for (const hair of [1e-9, -1e-9, 360]) {
        const viewer = fakeViewer({ controls: true, lights: PRESET });
        const shown = lightsOf(viewer);
        shown[1].azimuth = 180;
        shown[1].elevation = 20;
        viewer.change({ mode: 'model', lights: shown });
        viewer.camera = hair;
        viewer.follow();
        assert.deepEqual(viewer.turned(), [], `turned ${hair}`);
        shown[1].azimuth = -180;
        viewer.change({ mode: 'model', lights: shown });
        viewer.camera = -hair;
        viewer.follow();
        assert.deepEqual(viewer.turned(), [], `turned ${-hair}, set at -180`);
    }
});

test('environment: a light from the camera\'s side or from behind is brightest there', () => {
    const brightestColumn = (azimuth) => {
        const image = lighting.environment({ ambient: { color: '#000000', strength: 0 }, lights: [
            { color: '#ffffff', strength: 1, azimuth, elevation: 0 }
        ] }, { x: 0, z: 1 });
        let brightest = 0;
        for (let i = 1; i < image.width * image.height; i++) {
            if (image.data[i * 3] > image.data[brightest * 3]) {
                brightest = i;
            }
        }
        return brightest % image.width;
    };
    // u runs round from -x through -z, +x and +z: +z (the camera's side) three quarters round
    assert.ok(Math.abs(brightestColumn(0) - 192) <= 1, `from the camera: ${brightestColumn(0)}`);
    assert.ok(Math.abs(brightestColumn(180) - 64) <= 1, `from behind: ${brightestColumn(180)}`);
    assert.ok(Math.abs(brightestColumn(-90) - 0) <= 1 || brightestColumn(-90) >= 255, `from the left: ${brightestColumn(-90)}`);
});

test('rgbe: every pixel of every row is written', () => {
    const image = { width: 2, height: 3, data: Float32Array.from(Array(18).fill(0.5)) };
    const bytes = lighting.rgbe(image);
    const header = '#?RADIANCE\nFORMAT=32-bit_rle_rgbe\n\n-Y 3 +X 2\n';
    const pixels = bytes.slice(header.length);
    assert.equal(pixels.length, 24);
    for (let i = 0; i < 6; i++) {
        assert.deepEqual([...pixels.slice(i * 4, i * 4 + 4)], [128, 128, 128, 128], `pixel ${i}`);
    }
});

test('model-viewer: its cache is found by the renderer\'s symbol, on the element or the class it comes from', (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const placings = {
        'among other symbols': (viewer) => {
            const renderer = Object.getOwnPropertySymbols(viewer)[0];
            const value = viewer[renderer];
            delete viewer[renderer];
            viewer[Symbol('scene')] = {};
            viewer[renderer] = value;
        },
        'on its prototype': (viewer) => {
            const renderer = Object.getOwnPropertySymbols(viewer)[0];
            const value = viewer[renderer];
            delete viewer[renderer];
            Object.setPrototypeOf(viewer, { [renderer]: value });
        }
    };
    for (const [name, place] of Object.entries(placings)) {
        const { drag, show, load, frame, created } = modelViewerHarness({ theta: 0, phi: 75 }, false,
            { cache: true, dataset: { lights: rigData([30, -5]) }, setUp: (scene, viewer) => place(viewer) });
        load();
        t.mock.timers.tick(250);
        show();
        drag(5);
        frame();
        assert.equal(created(), 2, `${name}: with its cache, repainted on the next frame, not after a pause`);
    }
});
