// Run with: node --test test/babylon-camera-inputs.test.cjs
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { test } = require('node:test');
const { runInNewContext } = require('node:vm');

const source = readFileSync(join(__dirname, '../asset/js/babylon-viewer.js'), 'utf8');

function initialise(cameraType) {
    let camera;
    class UniversalCamera {
        constructor() {
            camera = this;
            this.wheelAdditions = 0;
            this.inputs = {
                attached: {},
                addMouseWheel: () => {
                    this.wheelAdditions++;
                    this.inputs.attached.mousewheel = {};
                }
            };
        }
        setTarget() {}
        attachControl(canvas, noPreventDefault) {
            this.controlCanvas = canvas;
            this.noPreventDefault = noPreventDefault;
        }
    }
    class ArcRotateCamera extends UniversalCamera {
        constructor() {
            super();
            this.inputs.attached.mousewheel = {};
        }
    }
    const BABYLON = {
        UniversalCamera,
        ArcRotateCamera,
        Vector3: class { static Zero() { return {}; } },
        Engine: class { runRenderLoop() {} },
        Scene: class { constructor() { this.lights = []; } },
        Color3: { FromHexString: () => ({ r: 0, g: 0, b: 0 }) },
        Color4: class {},
        HemisphericLight: class {},
        SceneLoader: { Append() {} }
    };
    const canvas = { dataset: { camera: cameraType, modelUrl: '/model.glb' } };
    runInNewContext(source, {
        BABYLON,
        window: { BABYLON, addEventListener() {} },
        document: { readyState: 'complete', querySelectorAll: () => [canvas] }
    });
    return { camera, canvas };
}

for (const type of ['arcRotate', 'universal', 'firstPerson']) {
    test(`${type}: camera controls may prevent browser scrolling`, () => {
        const { camera, canvas } = initialise(type);
        assert.equal(camera.controlCanvas, canvas);
        assert.equal(camera.noPreventDefault, false);
    });

    test(`${type}: adds a wheel input only when missing`, () => {
        const { camera } = initialise(type);
        assert.equal(camera.wheelAdditions, type === 'arcRotate' ? 0 : 1);
        assert.ok(camera.inputs.attached.mousewheel);
    });
}

// ---------------------------------------------------------------------------------------------
// The viewer's settings, loading, framing and lighting, against a hand-made Babylon.js that does
// just what the viewer asks of it. The settings come as the data-* attributes BabylonRenderer and
// Abstract3DRenderer write.
// ---------------------------------------------------------------------------------------------
const { createContext, runInContext } = require('node:vm');

let lightingRigCache = null;
/** The shared lighting helpers (asset/js/lighting-rig.js), loaded once */
function lightingRig() {
    if (!lightingRigCache) {
        const context = createContext({ console: { log() {}, warn() {}, error() {} } });
        context.window = context;
        runInContext(readFileSync(join(__dirname, '../asset/js/lighting-rig.js'), 'utf8'), context);
        lightingRigCache = context.ThreeDViewerLighting;
    }
    return lightingRigCache;
}

class Vector3 {
    constructor(x = 0, y = 0, z = 0) { Object.assign(this, { x, y, z }); }
    static Zero() { return new Vector3(); }
    static Center(a, b) { return new Vector3((a.x + b.x) / 2, (a.y + b.y) / 2, (a.z + b.z) / 2); }
    /** v as a row vector times the matrix's 3 x 3 part, as Babylon.js does */
    static TransformNormal(v, m) {
        const e = m.m;
        return new Vector3(v.x * e[0] + v.y * e[3] + v.z * e[6], v.x * e[1] + v.y * e[4] + v.z * e[7],
            v.x * e[2] + v.y * e[5] + v.z * e[8]);
    }
    clone() { return new Vector3(this.x, this.y, this.z); }
    add(v) { return new Vector3(this.x + v.x, this.y + v.y, this.z + v.z); }
    subtract(v) { return new Vector3(this.x - v.x, this.y - v.y, this.z - v.z); }
    scale(s) { return new Vector3(this.x * s, this.y * s, this.z * s); }
    negate() { return this.scale(-1); }
    length() { return Math.hypot(this.x, this.y, this.z); }
    normalize() {
        const l = this.length();
        this.x /= l;
        this.y /= l;
        this.z /= l;
        return this;
    }
}

/** A 3 x 3 matrix, row by row; Babylon.js multiplies row vectors, so a.multiply(b) turns by a, then b */
class Matrix {
    constructor(m) { this.m = m; }
    static Identity() { return new Matrix([1, 0, 0, 0, 1, 0, 0, 0, 1]); }
    static Invert(a) {
        const [a0, a1, a2, a3, a4, a5, a6, a7, a8] = a.m;
        const c0 = a4 * a8 - a5 * a7;
        const c1 = a5 * a6 - a3 * a8;
        const c2 = a3 * a7 - a4 * a6;
        const det = a0 * c0 + a1 * c1 + a2 * c2;
        return new Matrix([c0, a2 * a7 - a1 * a8, a1 * a5 - a2 * a4, c1, a0 * a8 - a2 * a6, a2 * a3 - a0 * a5,
            c2, a1 * a6 - a0 * a7, a0 * a4 - a1 * a3].map((v) => v / det));
    }
    static AboutY(angle) {
        const c = Math.cos(angle);
        const s = Math.sin(angle);
        return new Matrix([c, 0, -s, 0, 1, 0, s, 0, c]);
    }
    static AboutX(angle) {
        const c = Math.cos(angle);
        const s = Math.sin(angle);
        return new Matrix([1, 0, 0, 0, c, s, 0, -s, c]);
    }
    clone() { return new Matrix(this.m.slice()); }
    multiply(b) {
        const r = [];
        for (let i = 0; i < 3; i++) {
            for (let j = 0; j < 3; j++) {
                r.push(this.m[i * 3] * b.m[j] + this.m[i * 3 + 1] * b.m[3 + j] + this.m[i * 3 + 2] * b.m[6 + j]);
            }
        }
        return new Matrix(r);
    }
    getRotationMatrix() { return this.clone(); }
}

class Color3 {
    constructor(r = 0, g = 0, b = 0) { Object.assign(this, { r, g, b }); }
    /** As Babylon.js, but throwing where it would read past a string that is not a colour */
    static FromHexString(hex) {
        if (!/^#[0-9a-f]{6}$/i.test(hex)) {
            throw new Error('not a colour: ' + hex);
        }
        const n = parseInt(hex.substring(1), 16);
        return new Color3((n >> 16) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255);
    }
    static Black() { return new Color3(0, 0, 0); }
    clone() { return new Color3(this.r, this.g, this.b); }
    toHexString() {
        return '#' + [this.r, this.g, this.b].map((c) => Math.round(c * 255).toString(16).padStart(2, '0'))
            .join('').toUpperCase();
    }
}

/**
 * Runs the viewer on one canvas carrying the given data-* attributes and returns what it made.
 * meshes: the model's, each { name, min, max, material?, vertices? }; lights: any it brings.
 */
function babylonViewer({ dataset = {}, meshes = [{ name: 'model', min: [0, 0, 0], max: [2, 2, 2] }],
    modelLights = [], lighting = false, babylon = true, readyState = 'complete', xr = false,
    debugLayer = null, environmentTexture = null, stlLoader = false, loadingElement = true,
    noInputs = false, noAutoRotationBehavior = false } = {}) {
    const made = { engines: [], cameras: [], scenes: [], appends: [], imports: [], warnings: [], errors: [],
        timeouts: [], listeners: {}, documentListeners: {}, controllers: [], lookups: [] };
    class Light {
        constructor(name, vector, scene) {
            this.name = name;
            this.vector = vector;
            this.diffuse = new Color3(1, 1, 1);
            this.specular = new Color3(1, 1, 1);
            this.intensity = 1;
            scene.lights.push(this);
        }
    }
    class HemisphericLight extends Light {
        constructor(name, direction, scene) {
            super(name, direction, scene);
            this.direction = direction;
            this.groundColor = new Color3(0, 0, 0);
        }
    }
    class DirectionalLight extends Light {
        constructor(name, direction, scene) {
            super(name, direction, scene);
            this.direction = direction;
        }
    }
    class PointLight extends Light {
        constructor(name, position, scene) {
            super(name, position, scene);
            this.position = position;
        }
    }
    class SpotLight extends Light {}
    class StandardMaterial {}
    class PBRMaterial {}
    class Camera {
        constructor(name, scene) {
            this.name = name;
            this.scene = scene;
            this.targets = [];
            this.wheelAdded = 0;
            this.inputs = noInputs ? undefined : { attached: {}, addMouseWheel: () => { this.wheelAdded++; } };
            this.view = Matrix.Identity();
            made.cameras.push(this);
        }
        setTarget(target) {
            this.targets.push(target);
            this.target = target;
        }
        getTarget() { return this.target; }
        attachControl(canvas, noPreventDefault) { this.attached = [canvas, noPreventDefault]; }
        getViewMatrix() { return this.view; }
        getWorldMatrix() { return Matrix.Invert(this.view); }
    }
    class ArcRotateCamera extends Camera {
        constructor(name, alpha, beta, radius, target, scene) {
            super(name, scene);
            Object.assign(this, { alpha, beta, radius, initialTarget: target });
            if (this.inputs) {
                this.inputs.attached.mousewheel = {};
            }
            this.framing = { zoomOnBoundingInfo: (min, max) => { this.framing.zoomed = [min, max]; } };
        }
        set useAutoRotationBehavior(on) {
            this.autoRotation = on;
            this.autoRotationBehavior = on && !noAutoRotationBehavior ? {} : null;
        }
        getBehaviorByName(name) { return name === 'Framing' && this.useFramingBehavior ? this.framing : null; }
    }
    class UniversalCamera extends Camera {
        constructor(name, position, scene) {
            super(name, scene);
            this.position = position;
        }
    }
    class Engine {
        constructor(canvas, antialias, options) {
            Object.assign(this, { canvas, antialias, options, resized: 0 });
            made.engines.push(this);
        }
        runRenderLoop(loop) { this.loop = loop; }
        resize() { this.resized++; }
    }
    class Scene {
        constructor(engine) {
            this.engine = engine;
            this.lights = [];
            this.meshes = [];
            this.renders = 0;
            this.defaultMaterial = new StandardMaterial();
            this.useRightHandedSystem = false;
            this.environmentTexture = environmentTexture;
            this.debugLayer = debugLayer;
            this.environments = 0;
            this.defaultLights = [];
            const observers = [];
            this.observers = observers;
            this.onBeforeRenderObservable = {
                add: (f) => {
                    const observer = { f };
                    observers.push(observer);
                    return observer;
                },
                remove: (observer) => observers.splice(observers.indexOf(observer), 1)
            };
            made.scenes.push(this);
        }
        render() { this.renders++; }
        createDefaultLight(...args) {
            this.defaultLights.push(args);
            return new HemisphericLight('default light', new Vector3(0, 1, 0), this);
        }
        createDefaultEnvironment() {
            this.environments++;
            this.environmentAtLoad = this.meshes.length;
            return {};
        }
        createDefaultXRExperienceAsync(options) {
            this.xr = options;
            return { catch: (f) => { this.xrCatch = f; } };
        }
    }
    const model = meshes.map((m) => {
        const data = Object.assign({}, m.vertices);
        return Object.assign({ name: m.name, material: m.material === 'pbr' ? new PBRMaterial()
            : m.material === 'standard' ? new StandardMaterial() : undefined, refreshed: 0,
        // A copy, as Babylon.js may give: the viewer must set what it turns
        getVerticesData: (kind) => (data[kind] ? data[kind].slice() : null), setVerticesData: (kind, values) => { data[kind] = values; },
        refreshBoundingInfo() { this.refreshed++; }, data }, { min: m.min, max: m.max });
    });
    const add = (scene) => {
        scene.meshes.push(...model);
        modelLights.forEach((make) => make(scene, BABYLON));
    };
    const BABYLON = {
        Engine, Scene, Color3, Color4: class { constructor(r, g, b, a) { Object.assign(this, { r, g, b, a }); } },
        Vector3, Matrix, ArcRotateCamera, UniversalCamera, HemisphericLight, DirectionalLight, PointLight,
        SpotLight, StandardMaterial, PBRMaterial,
        VertexBuffer: { PositionKind: 'position', NormalKind: 'normal' },
        Mesh: {
            MinMax: (list) => {
                const min = new Vector3(Infinity, Infinity, Infinity);
                const max = new Vector3(-Infinity, -Infinity, -Infinity);
                list.forEach((mesh) => ['x', 'y', 'z'].forEach((axis, i) => {
                    min[axis] = Math.min(min[axis], mesh.min[i]);
                    max[axis] = Math.max(max[axis], mesh.max[i]);
                }));
                return { min, max };
            }
        },
        BoundingInfo: class {
            constructor(min, max) {
                this.minimum = min;
                this.maximum = max;
                this.boundingSphere = { radius: max.subtract(min).length() / 2 };
            }
        },
        SceneLoader: {
            Append(rootUrl, fileName, scene, onSuccess, onProgress, onError) {
                made.appends.push({ rootUrl, fileName, scene, onSuccess, onProgress, onError,
                    load: () => { add(scene); onSuccess(scene); } });
            },
            ImportMesh(names, rootUrl, fileName, scene, onSuccess, onProgress, onError) {
                made.imports.push({ names, rootUrl, fileName, scene, onSuccess, onProgress, onError,
                    load: () => { add(scene); onSuccess(model); } });
            }
        }
    };
    if (stlLoader) {
        BABYLON.STLFileLoader = { DO_NOT_ALTER_FILE_COORDINATES: true };
    }
    const loading = { textContent: 'Loading', classes: new Set(),
        classList: { add: (c) => loading.classes.add(c), remove: (c) => loading.classes.delete(c) } };
    const canvas = { dataset: Object.assign({ modelUrl: '/files/model.glb' },
        loadingElement ? { loadingId: 'loading-1' } : {}, dataset) };
    const window = {
        location: { protocol: 'https:' },
        addEventListener: (type, listener) => { made.listeners[type] = listener; }
    };
    if (babylon) {
        window.BABYLON = BABYLON;
    }
    if (lighting) {
        window.ThreeDViewerLighting = Object.assign({}, lightingRig(), {
            controller: (element, options) => made.controllers.push({ element, options })
        });
    }
    const context = {
        BABYLON,
        window,
        navigator: xr ? { xr: {} } : {},
        setTimeout: (f, delay) => made.timeouts.push({ f, delay }),
        console: { warn: (...args) => made.warnings.push(args), error: (...args) => made.errors.push(args), log() {} },
        document: {
            readyState,
            querySelectorAll: (selector) => (selector === '.threedviewer-babylon-canvas' ? [canvas] : []),
            getElementById: (id) => {
                made.lookups.push(id);
                return id === 'loading-1' ? loading : null;
            },
            addEventListener: (type, listener) => { made.documentListeners[type] = listener; }
        }
    };
    runInNewContext(source, context);
    const camera = made.cameras[0];
    const scene = made.scenes[0];
    const load = () => (made.imports[0] || made.appends[0]).load();
    const fail = (message, exception) => (made.imports[0] || made.appends[0]).onError(scene, message, exception);
    return { BABYLON, made, canvas, camera, scene, engine: made.engines[0], load, fail, loading, model, window };
}

const near = (actual, expected, message) => {
    assert.ok(Math.abs(actual - expected) < 1e-9, `${message || ''}: ${actual} is not ${expected}`);
};
const nearVector = (actual, expected, message) => {
    ['x', 'y', 'z'].forEach((axis, i) => near(actual[axis], expected[i], `${message || ''} ${axis}`));
};
const colourOf = (c) => [c.r, c.g, c.b].map((v) => Math.round(v * 255));

test('the background is the markup\'s colour, opaque, or #b5b5b5 without one', () => {
    const given = babylonViewer({ dataset: { backgroundColor: '#102030' } });
    assert.deepEqual({ ...given.scene.clearColor }, { r: 16 / 255, g: 32 / 255, b: 48 / 255, a: 1 });
    const none = babylonViewer();
    assert.deepEqual({ ...none.scene.clearColor }, { r: 0xb5 / 255, g: 0xb5 / 255, b: 0xb5 / 255, a: 1 });
    assert.equal(none.made.warnings.length, 0);
});

test('a background that is not a colour falls back to grey, with a warning', () => {
    const { scene, made } = babylonViewer({ dataset: { backgroundColor: 'red' } });
    assert.deepEqual({ ...scene.clearColor }, { r: 0.71, g: 0.71, b: 0.71, a: 1 });
    assert.equal(made.warnings.length, 1);
    assert.equal(made.warnings[0][1], 'red');
});

test('the engine draws the scene on the canvas, and follows the window\'s size', () => {
    const { engine, canvas, scene, made } = babylonViewer();
    assert.equal(engine.canvas, canvas);
    assert.equal(engine.antialias, true);
    assert.deepEqual({ ...engine.options }, { preserveDrawingBuffer: true, stencil: true });
    assert.equal(canvas.dataset.initialised, 'true');
    assert.equal(scene.engine, engine);
    engine.loop();
    assert.equal(scene.renders, 1);

    made.listeners.resize();
    assert.equal(engine.resized, 1);
    engine.isDisposed = true;
    made.listeners.resize();
    assert.equal(engine.resized, 1, 'not once disposed');
});

test('a canvas already started is left alone', () => {
    const { made } = babylonViewer({ dataset: { initialised: 'true' } });
    assert.equal(made.engines.length, 0);
});

test('before the page has loaded, the viewer waits for it; once interactive, it starts at once', () => {
    const waiting = babylonViewer({ readyState: 'loading' });
    assert.equal(waiting.made.engines.length, 0);
    waiting.made.documentListeners.DOMContentLoaded();
    assert.equal(waiting.made.engines.length, 1);
    assert.equal(babylonViewer({ readyState: 'interactive' }).made.engines.length, 1);
});

test('without Babylon.js, the viewer tries again every 100 ms, ten times, then gives up', () => {
    const { made, BABYLON } = babylonViewer({ babylon: false });
    for (let i = 0; i < 10; i++) {
        assert.equal(made.timeouts.length, i + 1, 'try ' + (i + 1));
        assert.equal(made.timeouts[i].delay, 100);
        made.timeouts[i].f();
    }
    assert.equal(made.timeouts.length, 10, 'no more tries');
    assert.equal(made.engines.length, 0);
    assert.deepEqual(made.errors, [['Babylon.js is not available.']]);

    const late = babylonViewer({ babylon: false });
    late.made.timeouts[0].f();
    late.window.BABYLON = BABYLON;
    late.made.timeouts[1].f();
    assert.equal(late.made.engines.length, 1, 'started once Babylon.js has loaded');
});

test('cameras: arc rotate by default, universal and first person as chosen', () => {
    for (const type of [undefined, 'arcRotate', 'unknown']) {
        const { camera, scene } = babylonViewer({ dataset: { camera: type } });
        assert.equal(camera.name, 'arcCamera', String(type));
        assert.equal(camera.alpha, Math.PI / 2);
        assert.equal(camera.beta, Math.PI / 2.5);
        assert.equal(camera.radius, 6);
        assert.deepEqual({ ...camera.initialTarget }, { x: 0, y: 0, z: 0 });
        assert.equal(camera.scene, scene);
    }
    const universal = babylonViewer({ dataset: { camera: 'universal' } }).camera;
    assert.equal(universal.name, 'universalCamera');
    assert.deepEqual({ ...universal.position }, { x: 0, y: 1.5, z: -5 });
    assert.equal(universal.speed, undefined, 'its own speed');

    const firstPerson = babylonViewer({ dataset: { camera: 'firstPerson' } }).camera;
    assert.equal(firstPerson.name, 'firstPersonCamera');
    assert.deepEqual({ ...firstPerson.position }, { x: 0, y: 1.5, z: -5 });
    assert.equal(firstPerson.speed, 0.35);
    assert.equal(firstPerson.inertia, 0.5);
    assert.equal(firstPerson.angularSensibility, 3000);
    assert.deepEqual({ ...firstPerson.targets[0] }, { x: 0, y: 0, z: 0 }, 'looking at the origin');
});

test('auto-rotation only for "true", and only for the arc rotate camera', () => {
    const on = babylonViewer({ dataset: { autoRotate: 'true' } }).camera;
    assert.equal(on.autoRotation, true);
    assert.deepEqual({ ...on.autoRotationBehavior },
        { idleRotationSpeed: 0.25, idleRotationWaitTime: 1000, idleRotationSpinupTime: 2000 });
    assert.equal(babylonViewer({ dataset: { autoRotate: 'false' } }).camera.autoRotation, undefined);
    assert.equal(babylonViewer({ dataset: { autoRotate: 'true', camera: 'universal' } }).camera.autoRotation,
        undefined);
});

test('lighting presets, scaled by data-light-brightness', () => {
    const hemi = babylonViewer({ lighting: true, dataset: { lightBrightness: '2' } }).scene.lights;
    assert.equal(hemi.length, 1);
    assert.equal(hemi[0].name, 'hemiLight');
    assert.deepEqual({ ...hemi[0].direction }, { x: 0, y: 1, z: 0 });
    assert.equal(hemi[0].intensity, 2);

    const directional = babylonViewer({ dataset: { lighting: 'directional' } }).scene.lights;
    assert.equal(directional[0].name, 'dirLight');
    assert.ok(directional[0] instanceof Object && directional[0].constructor.name === 'DirectionalLight');
    assert.deepEqual({ ...directional[0].direction }, { x: -1, y: -2, z: 1 });
    assert.deepEqual({ ...directional[0].position }, { x: 5, y: 10, z: -5 });
    assert.equal(directional[0].intensity, 1, 'brightness 1 without the lighting helpers');

    const point = babylonViewer({ dataset: { lighting: 'point' } }).scene.lights;
    assert.equal(point[0].name, 'pointLight');
    assert.deepEqual({ ...point[0].position }, { x: 0, y: 5, z: -5 });

    const environment = babylonViewer({ lighting: true, dataset: { lighting: 'environment', lightBrightness: '0.5' } });
    assert.deepEqual(environment.scene.defaultLights, [[true, true, 1]]);
    assert.equal(environment.scene.lights[0].intensity, 0.5);

    assert.equal(babylonViewer({ dataset: { lighting: 'unknown' } }).scene.lights[0].name, 'hemiLight');
});

test('without a model URL, the viewer says so and loads nothing', () => {
    const { made } = babylonViewer({ dataset: { modelUrl: '' } });
    assert.deepEqual(made.errors, [['Babylon viewer requires a model URL.']]);
    assert.equal(made.appends.length + made.imports.length, 0);
});

test('the model URL is split into its folder and file; a protocol-relative one gets the page\'s protocol', () => {
    const relative = babylonViewer({ dataset: { modelUrl: '//cdn.example/files/original/a/model.glb' } }).made.appends[0];
    assert.equal(relative.rootUrl, 'https://cdn.example/files/original/a/');
    assert.equal(relative.fileName, 'model.glb');
    const local = babylonViewer({ dataset: { modelUrl: '/files/model.gltf' } }).made.appends[0];
    assert.equal(local.rootUrl, '/files/');
    assert.equal(local.fileName, 'model.gltf');
    const bare = babylonViewer({ dataset: { modelUrl: 'model.obj' } }).made.appends[0];
    assert.equal(bare.rootUrl, '');
    assert.equal(bare.fileName, 'model.obj');
});

test('a model is appended to the scene, unless an STL up axis is chosen, when its meshes are imported', () => {
    const appended = babylonViewer({ stlLoader: true });
    assert.equal(appended.made.appends.length, 1);
    assert.equal(appended.made.imports.length, 0);
    assert.equal(appended.made.appends[0].scene, appended.scene);
    assert.equal(appended.BABYLON.STLFileLoader.DO_NOT_ALTER_FILE_COORDINATES, true, 'the loader left alone');

    const imported = babylonViewer({ stlLoader: true, dataset: { modelUrl: '/files/model.stl', stlUpAxis: 'z' } });
    assert.equal(imported.made.appends.length, 0);
    const [call] = imported.made.imports;
    assert.equal(call.names, '');
    assert.equal(call.rootUrl, '/files/');
    assert.equal(call.fileName, 'model.stl');
    assert.equal(call.scene, imported.scene);
    assert.equal(call.onProgress, null);
    assert.equal(imported.BABYLON.STLFileLoader.DO_NOT_ALTER_FILE_COORDINATES, false, 'the loader keeps its swap');

    // Without the STL loader, the up axis still imports the meshes
    assert.equal(babylonViewer({ dataset: { stlUpAxis: 'y' } }).made.imports.length, 1);
});

test('an STL model with Y up has its positions and normals turned, and its bounds refreshed', () => {
    const { load, model } = babylonViewer({ dataset: { stlUpAxis: 'y' }, meshes: [
        { name: 'a', min: [0, 0, 0], max: [1, 1, 1], vertices: { position: [1, 2, 3, 4, 5, 6], normal: [0, 1, 0, 0, 0, 1] } },
        { name: 'b', min: [0, 0, 0], max: [1, 1, 1], vertices: { position: [7, 8, 9] } }] });
    load();
    assert.deepEqual(model[0].data.position, [1, 3, -2, 4, 6, -5]);
    assert.deepEqual(model[0].data.normal, [0, 0, -1, 0, 1, -0]);
    assert.deepEqual(model[1].data.position, [7, 9, -8]);
    assert.equal(model[1].data.normal, undefined, 'no normals to turn');
    assert.equal(model[0].refreshed, 1);
    assert.equal(model[1].refreshed, 1);

    const z = babylonViewer({ dataset: { stlUpAxis: 'z' }, meshes: [
        { name: 'a', min: [0, 0, 0], max: [1, 1, 1], vertices: { position: [1, 2, 3] } }] });
    z.load();
    assert.deepEqual(z.model[0].data.position, [1, 2, 3], 'Z up: as the loader gives it');
    assert.equal(z.model[0].refreshed, 0);
});

test('once loaded: the loading message is hidden and the arc camera frames the model', () => {
    const { load, loading, camera, made } = babylonViewer({ meshes: [
        { name: '__root__', min: [-1000, -1000, -1000], max: [1000, 1000, 1000] },
        { name: 'a', min: [0, 0, 0], max: [10, 0, 0] },
        { name: 'b', min: [10, 0, 0], max: [20, 0, 0] }] });
    assert.deepEqual(made.lookups, ['loading-1']);
    load();
    assert.equal(loading.classes.has('hidden'), true);
    nearVector(camera.target, [10, 0, 0], 'aimed at the centre, the root left out');
    // Radius 10
    assert.equal(camera.radius, 22);
    assert.equal(camera.lowerRadiusLimit, 0);
    assert.equal(camera.upperRadiusLimit, 240);
    near(camera.minZ, 0.2);
    assert.equal(camera.maxZ, 2000);
    assert.equal(camera.wheelDeltaPercentage, 0.01);
    assert.equal(camera.pinchDeltaPercentage, 0.01);
    assert.equal(camera.useFramingBehavior, true);
    const framing = camera.framing;
    assert.equal(framing.framingTime, 0);
    assert.equal(framing.elevationReturnTime, -1);
    assert.equal(framing.zoomStopsAnimation, true);
    assert.equal(framing.radiusScale, 1.2);
    nearVector(framing.zoomed[0], [0, 0, 0]);
    nearVector(framing.zoomed[1], [20, 0, 0]);
});

test('the arc camera\'s limits for small and tiny models', () => {
    const small = babylonViewer({ meshes: [{ name: 'a', min: [0, 0, 0], max: [0.2, 0, 0] }] });
    small.load();
    // Radius 0.1
    near(small.camera.radius, 0.35);
    near(small.camera.upperRadiusLimit, 2.4);
    near(small.camera.minZ, 0.002);
    near(small.camera.maxZ, 20);

    const tiny = babylonViewer({ meshes: [{ name: 'a', min: [0, 0, 0], max: [0.002, 0, 0] }] });
    tiny.load();
    // Radius 0.001, taken as 0.05
    near(tiny.camera.radius, 0.3);
    near(tiny.camera.upperRadiusLimit, 1.8);
    near(tiny.camera.minZ, 0.001);
    near(tiny.camera.maxZ, 15);

    const endless = babylonViewer({ meshes: [{ name: 'a', min: [0, 0, 0], max: [Infinity, 0, 0] }] });
    endless.load();
    near(endless.camera.radius, 2.2, 'a radius that is not finite taken as 1');
});

test('once loaded: the universal camera moves back to see the whole model', () => {
    const cube = babylonViewer({ dataset: { camera: 'universal' }, meshes: [{ name: 'a', min: [0, 0, 0], max: [2, 2, 2] }] });
    cube.load();
    const r = Math.sqrt(3);
    nearVector(cube.camera.target, [1, 1, 1]);
    nearVector(cube.camera.position, [1 + 2.5 * r, 1 + 2.5 * r, 1 - 2.5 * r], 'from its radius');
    near(cube.camera.minZ, 0.02 * r);
    near(cube.camera.maxZ, 200 * r);

    const tiny = babylonViewer({ dataset: { camera: 'firstPerson' }, meshes: [{ name: 'a', min: [0, 0, 0], max: [0.02, 0, 0] }] });
    tiny.load();
    nearVector(tiny.camera.position, [1.51, 1.5, -1.5], 'at least 1.5 units away');
    near(tiny.camera.minZ, 0.001);
    near(tiny.camera.maxZ, 30);

    const long = babylonViewer({ dataset: { camera: 'universal' }, meshes: [{ name: 'a', min: [0, 0, 0], max: [4, 0, 0] }] });
    long.load();
    nearVector(long.camera.position, [8, 6, -6], 'one and a half times its length away');
    near(long.camera.maxZ, 400);
});

test('a scene with nothing loaded keeps its camera', () => {
    const { load, camera } = babylonViewer({ meshes: [{ name: '__root__', min: [0, 0, 0], max: [5, 5, 5] }] });
    load();
    assert.equal(camera.radius, 6);
    assert.equal(camera.targets.length, 1);
});

test('the default environment is made only once the model is in the scene', () => {
    const { load, scene } = babylonViewer({ dataset: { environment: 'default' } });
    assert.equal(scene.environments, 0);
    load();
    assert.equal(scene.environments, 1);
    assert.equal(scene.environmentAtLoad, 1, 'the model already in the scene');
    assert.equal(scene.environmentIntensity, 1);

    const none = babylonViewer({ dataset: { environment: 'none' } });
    none.load();
    assert.equal(none.scene.environments, 0);
});

test('the environment\'s light follows data-light-brightness, and is off with a rig', () => {
    const plain = babylonViewer({ lighting: true, dataset: { lightBrightness: '1.5' } });
    plain.load();
    assert.equal(plain.scene.environmentIntensity, 1.5);
    const rigged = babylonViewer({ lighting: true, dataset: { lights: JSON.stringify({ ambient: {}, lights: [] }) } });
    rigged.load();
    assert.equal(rigged.scene.environmentIntensity, 0);
});

test('a model that fails to load says so, and the error is logged', () => {
    const { fail, loading, made } = babylonViewer();
    loading.classes.add('hidden');
    const exception = new Error('404');
    fail('Unable to load', exception);
    assert.equal(loading.textContent, 'Unable to load 3D model');
    assert.equal(loading.classes.has('hidden'), false);
    assert.deepEqual(made.errors, [['Babylon.js loader error:', 'Unable to load', exception]]);

    const imported = babylonViewer({ dataset: { stlUpAxis: 'z' } });
    imported.fail('bad', null);
    assert.equal(imported.loading.textContent, 'Unable to load 3D model', 'importing too');
});

test('without a loading element, loading and failing still work', () => {
    const { load, fail, made, camera } = babylonViewer({ loadingElement: false });
    assert.deepEqual(made.lookups, [], 'none looked up');
    load();
    assert.equal(camera.radius, Math.sqrt(12) / 2 * 2.2);
    fail('bad', null);
    assert.equal(made.errors.length, 1);
});

test('the inspector is shown only when asked for and available', () => {
    let shown = null;
    let caught = null;
    const debugLayer = { show: (options) => { shown = options; return { catch: (f) => { caught = f; } }; } };
    const on = babylonViewer({ debugLayer, dataset: { showInspector: 'true' } });
    on.load();
    assert.deepEqual({ ...shown }, { embedMode: true,
        inspectorURL: 'https://cdn.babylonjs.com/inspector/babylon.inspector.bundle.js' });
    const error = new Error('offline');
    caught(error);
    assert.deepEqual(on.made.warnings, [['Unable to show Babylon.js inspector.', error]]);

    shown = null;
    babylonViewer({ debugLayer, dataset: { showInspector: 'false' } }).load();
    assert.equal(shown, null);
    babylonViewer({ dataset: { showInspector: 'true' } }).load();
});

test('WebXR is offered only when asked for and the browser has it', () => {
    const on = babylonViewer({ xr: true, dataset: { enableXr: 'true' } });
    assert.deepEqual({ ...on.scene.xr }, { disableTeleportation: false });
    const error = new Error('no headset');
    on.scene.xrCatch(error);
    assert.deepEqual(on.made.warnings, [['WebXR initialisation failed:', error]]);
    assert.equal(babylonViewer({ xr: true, dataset: { enableXr: 'false' } }).scene.xr, undefined);
    assert.equal(babylonViewer({ dataset: { enableXr: 'true' } }).scene.xr, undefined);
});

const RIG = JSON.stringify({ ambient: { color: '#102030', strength: 0.5 }, lights: [
    { color: '#ff0000', strength: 1, azimuth: 90, elevation: 0 },
    { color: '#00ff00', strength: 1.5, azimuth: 0, elevation: 30 }] });

test('a light rig from data-lights replaces the preset lights', () => {
    const { scene } = babylonViewer({ lighting: true, dataset: { lights: RIG, lightBrightness: '2',
        lighting: 'directional' } });
    assert.deepEqual(scene.lights.map((l) => l.name), ['rigAmbient', 'rigLight1', 'rigLight2']);
    const [ambient, first, second] = scene.lights;
    assert.equal(ambient.constructor.name, 'HemisphericLight');
    assert.deepEqual({ ...ambient.direction }, { x: 0, y: 1, z: 0 });
    assert.deepEqual(colourOf(ambient.diffuse), [16, 32, 48]);
    assert.deepEqual(colourOf(ambient.groundColor), [16, 32, 48], 'the same from below');
    assert.notEqual(ambient.groundColor, ambient.diffuse);
    assert.deepEqual(colourOf(ambient.specular), [0, 0, 0], 'no highlights');
    assert.equal(ambient.intensity, 1);
    assert.equal(first.constructor.name, 'DirectionalLight');
    assert.deepEqual({ ...first.direction }, { x: 0, y: 0, z: -1 });
    assert.deepEqual(colourOf(first.diffuse), [255, 0, 0]);
    assert.deepEqual(colourOf(first.specular), [255, 0, 0]);
    assert.notEqual(first.specular, first.diffuse);
    assert.equal(first.intensity, 2);
    assert.deepEqual(colourOf(second.diffuse), [0, 255, 0]);
    assert.equal(second.intensity, 3);
});

test('once loaded, the rig is aimed from the camera\'s side, and scaled for PBR materials only', () => {
    // The arc camera at alpha pi/2 looks from +z; in this left-handed scene +x is to its left
    const pbr = babylonViewer({ lighting: true, dataset: { lights: RIG }, meshes: [{ name: 'a', min: [0, 0, 0],
        max: [1, 1, 1], material: 'pbr' }] });
    pbr.load();
    const [ambient, first, second] = pbr.scene.lights;
    near(ambient.intensity, 0.5, 'the ambient light never scaled');
    near(first.intensity, Math.PI);
    near(second.intensity, 1.5 * Math.PI);
    nearVector(first.direction, [1, 0, 0], 'from the right, travelling left');
    nearVector(second.direction, [0, -0.5, -Math.cos(Math.PI / 6)], 'from the front, 30 degrees up');

    const standard = babylonViewer({ lighting: true, dataset: { lights: RIG }, meshes: [
        { name: 'a', min: [0, 0, 0], max: [1, 1, 1], material: 'standard' },
        { name: 'b', min: [0, 0, 0], max: [1, 1, 1] }] });
    standard.load();
    near(standard.scene.lights[1].intensity, 1, 'standard materials: as it is');

    const empty = babylonViewer({ lighting: true, dataset: { lights: RIG }, meshes: [] });
    empty.load();
    near(empty.scene.lights[1].intensity, Math.PI, 'no meshes: as PBR');

    const right = babylonViewer({ lighting: true, dataset: { lights: RIG } });
    right.scene.useRightHandedSystem = true;
    right.load();
    nearVector(right.scene.lights[1].direction, [-1, 0, 0], 'right-handed: +x is to the camera\'s right');
});

test('with a universal camera, the rig is aimed from where the camera is', () => {
    const { scene, load } = babylonViewer({ lighting: true, dataset: { lights: RIG, camera: 'universal' },
        meshes: [{ name: 'a', min: [-1, -1, -1], max: [1, 1, 1] }] });
    load();
    // The camera at (o, o, -o) from the centre: its side is (1, 0, -1) / sqrt 2
    const second = scene.lights[2];
    const level = Math.cos(Math.PI / 6);
    nearVector(second.direction, [-level * Math.SQRT1_2, -0.5, level * Math.SQRT1_2]);
});

test('the lighting controls are told the preset\'s lights, not the model\'s, once the model is framed', () => {
    const { made, load, canvas } = babylonViewer({ lighting: true,
        dataset: { lighting: 'point', lightingMode: 'viewer', lightBrightness: '2' },
        modelLights: [(s, B) => new B.DirectionalLight('model light', new Vector3(0, -1, 0), s)],
        meshes: [{ name: 'a', min: [0, 0, 0], max: [2, 0, 0] }] });
    assert.equal(made.controllers.length, 0);
    load();
    assert.equal(made.controllers.length, 1);
    const { element, options } = made.controllers[0];
    assert.equal(element, canvas);
    assert.equal(options.mode, 'viewer');
    assert.equal(options.leftHanded, true);
    nearVector({ ...options.back, y: 0 }, [0, 0, 1], 'the camera\'s side');
    assert.equal(options.lights.length, 1);
    const [point] = options.lights;
    assert.equal(point.id, 'point0');
    assert.equal(point.kind, 'point');
    assert.equal(point.color, '#ffffff');
    assert.equal(point.strength, 2);
    // From the target (1, 0, 0) to (0, 5, -5)
    const length = Math.sqrt(1 + 25 + 25);
    nearVector(point.direction, [-1 / length, 5 / length, -5 / length]);
    assert.equal('groundColor' in point, false);
});

test('the lighting controls are told hemispheric, directional and environment lights', () => {
    const sky = babylonViewer({ lighting: true, environmentTexture: {} });
    sky.scene.lights[0].groundColor = new Color3(1, 0, 0);
    sky.load();
    const lights = sky.made.controllers[0].options.lights;
    assert.deepEqual(JSON.parse(JSON.stringify(lights.map((l) => [l.id, l.kind]))), [['sky0', 'sky'], ['environment', 'environment']]);
    assert.equal(lights[0].groundColor, '#ff0000');
    assert.equal(lights[0].color, '#ffffff');
    nearVector(lights[0].direction, [0, 1, 0]);
    assert.notEqual(lights[0].direction, sky.scene.lights[0].direction);
    assert.equal(lights[1].strength, 1);
    assert.equal(lights[1].direction, undefined);

    const key = babylonViewer({ lighting: true, dataset: { lighting: 'directional' } });
    key.load();
    const [light] = key.made.controllers[0].options.lights;
    assert.deepEqual([light.id, light.kind], ['key0', 'key']);
    nearVector(light.direction, [1, 2, -1], 'towards the light');
    assert.equal(key.made.controllers[0].options.lights.length, 1, 'no environment without its texture');

    const rigged = babylonViewer({ lighting: true, environmentTexture: {}, dataset: { lights: RIG },
        meshes: [{ name: 'a', min: [0, 0, 0], max: [1, 1, 1], material: 'pbr' }] });
    rigged.load();
    const rig = rigged.made.controllers[0].options.lights;
    assert.deepEqual(JSON.parse(JSON.stringify(rig.map((l) => [l.id, l.kind]))), [['ambient', 'ambient'], ['light1', 'light'], ['light2', 'light']]);
    assert.equal(rig[0].color, '#102030');
    assert.equal(rig[0].direction, undefined);
    near(rig[1].strength, 1, 'the rig\'s strength, before scaling for PBR');
    near(rig[2].strength, 1.5);
    nearVector(rig[1].direction, [-1, 0, 0], 'towards the light');
});

test('without the lighting helpers, no controls are set up', () => {
    const { load, scene } = babylonViewer({ dataset: { lightBrightness: '2' } });
    load();
    assert.equal(scene.lights[0].intensity, 1);
});

test('the lighting controls change the viewer\'s lights', () => {
    const rigged = babylonViewer({ lighting: true, dataset: { lights: RIG }, environmentTexture: {},
        meshes: [{ name: 'a', min: [0, 0, 0], max: [1, 1, 1], material: 'pbr' }] });
    rigged.load();
    const { set } = rigged.made.controllers[0].options;
    const [ambient, first] = rigged.scene.lights;
    set({ id: 'ambient', color: '#336699', strength: 0.25 });
    assert.deepEqual(colourOf(ambient.diffuse), [0x33, 0x66, 0x99]);
    assert.deepEqual(colourOf(ambient.groundColor), [0x33, 0x66, 0x99]);
    assert.notEqual(ambient.groundColor, ambient.diffuse);
    assert.equal(ambient.intensity, 0.25, 'the ambient light not scaled');
    const specular = first.specular;
    set({ id: 'light1', color: '#00ffff', strength: 2 });
    assert.deepEqual(colourOf(first.diffuse), [0, 255, 255]);
    assert.deepEqual(colourOf(first.specular), [0, 255, 255]);
    assert.notEqual(first.specular, specular);
    assert.notEqual(first.specular, first.diffuse);
    near(first.intensity, 2 * Math.PI, 'scaled for PBR');
    set({ id: 'environment', strength: 0.7 });
    assert.equal(rigged.scene.environmentIntensity, 0.7);

    const sky = babylonViewer({ lighting: true });
    sky.load();
    const hemi = sky.scene.lights[0];
    sky.made.controllers[0].options.set({ id: 'sky0', color: '#010203', groundColor: '#040506', strength: 3 });
    assert.deepEqual(colourOf(hemi.diffuse), [1, 2, 3]);
    assert.deepEqual(colourOf(hemi.groundColor), [4, 5, 6]);
    assert.equal(hemi.intensity, 3);

    const key = babylonViewer({ lighting: true, dataset: { lighting: 'directional' } });
    key.load();
    const light = key.scene.lights[0];
    const keySpecular = light.specular;
    key.made.controllers[0].options.set({ id: 'key0', color: '#010203', strength: 3 });
    assert.equal(light.specular, keySpecular, 'a preset light keeps its highlights');
    assert.equal(light.intensity, 3);
});

test('the lighting controls aim the viewer\'s lights, and turn the environment with them', () => {
    let reflection = null;
    const quarter = Matrix.AboutY(Math.PI / 2);
    const x = { x: 1, y: 0, z: 0 };
    const turned = Vector3.TransformNormal(new Vector3(1, 0, 0), quarter);

    const sky = babylonViewer({ lighting: true, environmentTexture: { setReflectionTextureMatrix: (m) => { reflection = m; } } });
    sky.load();
    sky.made.controllers[0].options.place([{ id: 'sky0', direction: x }, { id: 'environment' }], quarter);
    nearVector(sky.scene.lights[0].direction, [turned.x, turned.y, turned.z], 'a sky light points to it');
    nearVector(Vector3.TransformNormal(turned, reflection), [1, 0, 0], 'the environment sampled through the inverse');

    const key = babylonViewer({ lighting: true, dataset: { lighting: 'directional' }, environmentTexture: {} });
    key.load();
    key.made.controllers[0].options.place([{ id: 'key0', direction: x }], quarter);
    nearVector(key.scene.lights[0].direction, [-turned.x, -turned.y, -turned.z], 'a key light shines from it');

    const point = babylonViewer({ lighting: true, dataset: { lighting: 'point' },
        meshes: [{ name: 'a', min: [0, 0, 0], max: [2, 0, 0] }] });
    point.load();
    point.made.controllers[0].options.place([{ id: 'point0', direction: x }], quarter);
    const distance = Math.sqrt(1 + 25 + 25);
    nearVector(point.scene.lights[0].position, [1 + turned.x * distance, turned.y * distance, turned.z * distance],
        'a point light as far from the target as it was');
});

test('the lighting controls follow the camera through the scene\'s render observers', () => {
    const { load, made, scene } = babylonViewer({ lighting: true });
    load();
    const { follow } = made.controllers[0].options;
    const first = () => {};
    const second = () => {};
    follow(first);
    assert.deepEqual(scene.observers.map((o) => o.f), [first]);
    follow(second);
    assert.deepEqual(scene.observers.map((o) => o.f), [second], 'one at a time');
    follow(null);
    assert.deepEqual(scene.observers, []);
    follow(null);
    assert.deepEqual(scene.observers, [], 'stopping twice removes nothing else');
});

test('the lighting controls turn with Babylon.js matrices', () => {
    const { load, made, camera } = babylonViewer({ lighting: true });
    load();
    const { turns } = made.controllers[0].options;
    const aboutY = Matrix.AboutY(Math.PI / 2);
    const aboutX = Matrix.AboutX(Math.PI / 2);
    const x = { x: 1, y: 0, z: 0 };
    const v = (p) => [p.x, p.y, p.z];
    const firstY = Vector3.TransformNormal(Vector3.TransformNormal(new Vector3(1, 0, 0), aboutY), aboutX);

    nearVector(turns.apply(turns.identity(), { x: 1, y: 2, z: 3 }), [1, 2, 3], 'identity');
    nearVector(turns.apply(turns.then(aboutY, aboutX), x), v(firstY), 'first, then second');
    nearVector(turns.apply(turns.invert(aboutY), turns.apply(aboutY, { x: 1, y: 2, z: 3 })), [1, 2, 3], 'invert');
    const copy = turns.clone(aboutY);
    assert.notEqual(copy, aboutY);
    assert.deepEqual(copy.m, aboutY.m);

    camera.view = aboutY;
    assert.deepEqual(turns.camera().m, aboutY.m, 'the camera\'s view');
    nearVector(turns.apply(turns.since(aboutY), { x: 1, y: 2, z: 3 }), [1, 2, 3], 'no turn since');
    camera.view = aboutY.multiply(aboutX);
    const since = turns.since(aboutY);
    assert.ok(Math.abs(turns.apply(since, x).x - 1) > 0.5, 'the camera has turned');
    // The turn since, then the camera's view now, is its view then
    for (const p of [x, { x: 0, y: 1, z: 0 }, { x: 1, y: 2, z: 3 }]) {
        nearVector(turns.apply(turns.then(since, turns.camera()), p), v(turns.apply(aboutY, p)), 'the turn since');
    }
});

test('a rig is scaled by pi when any of the model\'s materials is not a standard one', () => {
    const mixed = babylonViewer({ lighting: true, dataset: { lights: RIG }, meshes: [
        { name: 'a', min: [0, 0, 0], max: [1, 1, 1], material: 'standard' },
        { name: 'b', min: [0, 0, 0], max: [1, 1, 1], material: 'pbr' }] });
    mixed.load();
    near(mixed.scene.lights[1].intensity, Math.PI);
});

test('a camera without inputs, or without an auto-rotation behaviour, still starts', () => {
    for (const camera of ['arcRotate', 'universal']) {
        const { made } = babylonViewer({ noInputs: true, dataset: { camera } });
        assert.equal(made.engines[0].loop !== undefined, true, camera);
    }
    const { camera } = babylonViewer({ noAutoRotationBehavior: true, dataset: { autoRotate: 'true' } });
    assert.equal(camera.autoRotation, true);
    assert.equal(camera.autoRotationBehavior, null);
});
