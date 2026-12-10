// Run with: node --test test/stl-viewer.test.cjs
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { test } = require('node:test');
const { runInNewContext } = require('node:vm');

const source = readFileSync(join(__dirname, '../asset/js/stl-viewer.js'), 'utf8');

class Element {
    constructor(className, width, height) {
        this.className = className;
        this.clientWidth = width;
        this.clientHeight = height;
        this.children = [];
        this.parentElement = null;
        this.dataset = {};
        this.style = {};
    }
    appendChild(child) {
        child.parentElement = this;
        this.children.push(child);
    }
}

/**
 * Runs the viewer script on a page holding the given media blocks, each of the STL viewers' with
 * an element carrying its settings, and returns the renderers it created and each viewer element
 */
function initialise(blocks, viewerBlocks, { failFirst = false, observe = false } = {}) {
    const viewers = viewerBlocks.map((block, i) => {
        const element = new Element('threedviewer-stl-loading', 0, 0);
        element.dataset.stlUrl = '/mesh' + i + '.stl';
        block.appendChild(element);
        return element;
    });

    const renderers = [];
    let ready;
    class Stub {
        constructor() {
            this.position = { set() { return this; }, normalize() {} };
            this.children = [];
        }
        add() {}
        updateProjectionMatrix() {}
    }
    const THREE = {
        Color: Stub,
        Scene: Stub,
        AmbientLight: Stub,
        DirectionalLight: Stub,
        PerspectiveCamera: class extends Stub {
            constructor(fov, aspect) {
                super();
                this.aspect = aspect;
            }
        },
        WebGLRenderer: class {
            constructor() {
                if (failFirst && !failed) {
                    failed = true;
                    throw new Error('Error creating WebGL context.');
                }
                renderers.push(this);
                this.domElement = new Element('', 0, 0);
            }
            setSize(width, height) {
                this.size = [width, height];
            }
            setClearColor() {}
            render() {
                this.renders = (this.renders || 0) + 1;
            }
        },
        OrbitControls: class { update() {} },
        STLLoader: class {
            load(url, onLoad, onProgress, onError) {
                loaded.push(url);
                callbacks.push({ onLoad, onProgress, onError });
            }
        }
    };
    let failed = false;
    const loaded = [];
    const callbacks = [];
    // Frames run only when a test asks, and each viewer's visibility is reported when a test says
    const frames = [];
    const observers = [];
    const window = { addEventListener() {} };
    if (observe) {
        window.IntersectionObserver = class {
            constructor(callback) { this.callback = callback; }
            observe(element) { observers.push({ element, report: (on) => this.callback([{ isIntersecting: on }]) }); }
        };
    }
    const context = {
        THREE,
        console: { log() {}, error: (...args) => errors.push(args) },
        window,
        IntersectionObserver: window.IntersectionObserver,
        requestAnimationFrame: (f) => frames.push(f),
        document: {
            addEventListener: (type, listener) => { ready = listener; },
            querySelectorAll: (selector) => (selector === '[data-stl-url]' ? viewers : []),
            querySelector: (selector) => (selector === '.media-render' ? blocks[0] : null)
        }
    };
    const errors = [];
    runInNewContext(source, context);
    ready();
    const runFrame = () => frames.splice(0).forEach((f) => f());
    return { renderers, viewers, loaded, ready, callbacks, errors, observers, runFrame, frames };
}

test('draws in its own media block when other media come before it', () => {
    const thumbnail = new Element('media-render file', 300, 200);
    const viewerBlock = new Element('media-render file', 800, 500);

    const { renderers: [renderer] } = initialise([thumbnail, viewerBlock], [viewerBlock]);

    assert.equal(renderer.domElement.parentElement, viewerBlock);
    assert.deepEqual(thumbnail.children, []);
    assert.deepEqual(renderer.size, [800, 500]);
});

test('keeps to its own media block when resized', () => {
    const thumbnail = new Element('media-render file', 300, 200);
    const viewerBlock = new Element('media-render file', 800, 500);
    const { renderers: [renderer], viewers: [viewer] } = initialise([thumbnail, viewerBlock], [viewerBlock]);

    viewerBlock.clientWidth = 600;
    viewer.threedviewerStl.resize();

    assert.deepEqual(renderer.size, [600, 500]);
});

test('every STL on the page gets a viewer of its own', () => {
    const first = new Element('media-render file', 800, 500);
    const second = new Element('media-render file', 400, 300);
    const { renderers, viewers, loaded, ready } = initialise([first, second], [first, second]);

    assert.equal(renderers.length, 2);
    assert.equal(renderers[0].domElement.parentElement, first);
    assert.equal(renderers[1].domElement.parentElement, second);
    assert.deepEqual(loaded, ['/mesh0.stl', '/mesh1.stl'], 'each loads its own model');
    assert.notEqual(viewers[0].threedviewerStl.scene, viewers[1].threedviewerStl.scene, 'each has its own scene');

    // Started again, as by the script loaded twice, it makes no more viewers
    ready();
    assert.equal(renderers.length, 2, 'no viewer is started twice');

    // Resizing one leaves the other as it is
    second.clientWidth = 200;
    viewers[1].threedviewerStl.resize();
    assert.deepEqual(renderers[0].size, [800, 500]);
    assert.deepEqual(renderers[1].size, [200, 300]);
});

test('a viewer that fails to start says so, and the others still start', () => {
    const first = new Element('media-render file', 800, 500);
    const second = new Element('media-render file', 400, 300);
    const { renderers, viewers, errors } = initialise([first, second], [first, second], { failFirst: true });

    assert.equal(viewers[0].textContent, 'Error: Could not show the model');
    assert.equal(errors.length, 1, 'the error is logged');
    assert.equal(renderers.length, 1);
    assert.equal(renderers[0].domElement.parentElement, second, 'the second viewer starts all the same');
    assert.ok(viewers[1].threedviewerStl);
});

test('a model that downloads but fails to load shows its error, though its message was hidden', () => {
    const block = new Element('media-render file', 800, 500);
    const { viewers: [viewer], callbacks: [loading] } = initialise([block], [block]);

    loading.onProgress({ lengthComputable: true, loaded: 10, total: 10 });
    assert.equal(viewer.style.display, 'none', 'hidden once downloaded');
    loading.onError(new Error('not an STL'));
    assert.equal(viewer.style.display, '', 'shown again');
    assert.equal(viewer.textContent, 'Error loading STL model. Please verify the file exists.');
});

test('a viewer renders only while it is on screen', () => {
    const first = new Element('media-render file', 800, 500);
    const second = new Element('media-render file', 800, 500);
    const { renderers, observers, runFrame, frames } = initialise([first, second], [first, second], { observe: true });
    assert.deepEqual(observers.map((o) => o.element), [first, second], 'each viewer watches its own container');

    observers[1].report(false);
    runFrame();
    runFrame();
    assert.equal(renderers[0].renders, 3, 'on screen: a render each frame');
    assert.equal(renderers[1].renders, 1, 'off screen: none after the first');
    assert.equal(frames.length, 1, 'and no frame waiting for it');

    observers[1].report(true);
    runFrame();
    assert.equal(renderers[1].renders, 3, 'back on screen, it renders again');
    observers[1].report(true);
    runFrame();
    assert.equal(renderers[1].renders, 4, 'one loop, however often it is reported on screen');
});

// ---------------------------------------------------------------------------------------------
// The viewer's settings, framing, lighting and resources, with the real Three.js r120 the module
// ships (asset/vendor/three) and fakes only for what needs a browser: WebGL, the orbit controls,
// the file download and the observers. The settings come as the data-* attributes that
// StlRenderer and Abstract3DRenderer write.
// ---------------------------------------------------------------------------------------------
const { createContext, runInContext } = require('node:vm');

let realThreeCache = null;
/** Three.js r120 as shipped, loaded once: each viewer gets its own object inheriting from it */
function realThree() {
    if (!realThreeCache) {
        const context = createContext({ console: { log() {}, warn() {}, error() {} } });
        context.self = context.window = context;
        runInContext(readFileSync(join(__dirname, '../asset/vendor/three/three.min.js'), 'utf8'), context);
        realThreeCache = context.THREE;
    }
    return realThreeCache;
}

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

/**
 * Starts one STL viewer on an element carrying the given data-* attributes, inside a container of
 * the given size, and returns what it made
 */
function stlViewer({ dataset = {}, url = '/files/model.stl', width = 800, height = 500, lighting = false,
    resizeObserver = false, intersection = false, failRenderer = false } = {}) {
    const T = realThree();
    const made = { renderers: [], controls: [], loads: [], controllers: [], resizeObservers: [],
        intersections: [], listeners: [], logs: [], errors: [], frames: [] };
    const THREE = Object.create(T);
    THREE.WebGLRenderer = class {
        constructor(options) {
            if (failRenderer) {
                throw new Error('Error creating WebGL context.');
            }
            this.options = options;
            this.domElement = { canvas: true };
            this.renders = 0;
            made.renderers.push(this);
        }
        setSize(w, h) { this.size = [w, h]; }
        setClearColor(colour) { this.clearColor = colour; }
        render(scene, camera) {
            this.renders++;
            this.rendered = [scene, camera];
        }
    };
    THREE.OrbitControls = class {
        constructor(camera, domElement) {
            this.camera = camera;
            this.domElement = domElement;
            // Where the camera was each time the controls were updated
            this.updates = [];
            made.controls.push(this);
        }
        update() { this.updates.push(this.camera.position.toArray()); }
    };
    THREE.STLLoader = class {
        load(url, onLoad, onProgress, onError) { made.loads.push({ url, onLoad, onProgress, onError }); }
    };
    const container = { clientWidth: width, clientHeight: height, children: [],
        appendChild(child) { this.children.push(child); } };
    const element = { dataset: Object.assign(url ? { stlUrl: url } : {}, dataset), style: {},
        parentElement: container };
    let ready;
    const window = { addEventListener: (type, listener, capture) => made.listeners.push({ type, listener, capture }) };
    const context = {
        THREE,
        window,
        console: { log: (...args) => made.logs.push(args), error: (...args) => made.errors.push(args) },
        requestAnimationFrame: (f) => made.frames.push(f),
        document: {
            addEventListener: (type, listener) => {
                made.documentEvent = type;
                ready = listener;
            },
            querySelectorAll: (selector) => (selector === '[data-stl-url]' ? [element] : [])
        }
    };
    if (lighting) {
        const real = lightingRig();
        window.ThreeDViewerLighting = context.ThreeDViewerLighting = Object.assign({}, real, {
            controller: (target, options) => made.controllers.push({ element: target, options })
        });
    }
    if (resizeObserver) {
        window.ResizeObserver = context.ResizeObserver = class {
            constructor(callback) {
                this.callback = callback;
                made.resizeObservers.push(this);
            }
            observe(target) { this.observed = target; }
        };
    }
    if (intersection) {
        window.IntersectionObserver = context.IntersectionObserver = class {
            constructor(callback) {
                this.callback = callback;
                made.intersections.push(this);
            }
            observe(target) { this.observed = target; }
        };
    }
    runInNewContext(source, context);
    ready();
    const runFrame = () => made.frames.splice(0).forEach((f) => f());
    const geometry = (min, max) => {
        const g = new T.BufferGeometry();
        g.setAttribute('position', new T.Float32BufferAttribute([...min, ...max, ...min], 3));
        return g;
    };
    return { T, element, container, made, viewer: element.threedviewerStl, runFrame, geometry,
        renderer: made.renderers[0], controls: made.controls[0], loading: made.loads[0] };
}

// Plain copies of values made in the viewer's realm, to compare structurally
const plain = (value) => JSON.parse(JSON.stringify(value));
const near = (actual, expected, message) => {
    assert.ok(Math.abs(actual - expected) < 1e-6, `${message || ''}: ${actual} is not ${expected}`);
};
const nearAll = (actual, expected, message) => {
    assert.equal(actual.length, expected.length, message);
    expected.forEach((v, i) => near(actual[i], v, `${message || ''} [${i}]`));
};
const meshOf = (viewer, T) => viewer.scene.children.find((child) => child instanceof T.Mesh);
// The distance at which the viewer frames a model 50 units across in a container at least as
// wide as it is tall: half of it over tan(half the 60 degree field of view), and half as much again
const FRAMED_50 = 25 / Math.tan(Math.PI / 6) * 1.5;

test('without settings: white model on black, no grid, no rotation, Y up, default lights', () => {
    const { T, viewer, renderer, controls, loading, geometry } = stlViewer();

    assert.equal(renderer.clearColor.getHexString(), '000000', 'black background');
    assert.equal(controls.autoRotate, false, 'no auto-rotation');
    assert.deepEqual(plain(viewer.scene.children.filter((child) => child instanceof T.GridHelper)), [], 'no grid');
    const [ambient, key] = viewer.scene.children;
    assert.ok(ambient instanceof T.AmbientLight);
    assert.equal(ambient.color.getHexString(), 'ffffff');
    near(ambient.intensity, 0.6, 'ambient');
    assert.ok(key instanceof T.DirectionalLight);
    assert.equal(key.color.getHexString(), 'ffffff');
    near(key.intensity, 0.8, 'key light');
    nearAll(key.position.toArray(), [0, Math.SQRT1_2, Math.SQRT1_2], 'key light from the front, 45 degrees up');
    assert.equal(viewer.scene.children.length, 2, 'only those lights before the model loads');

    loading.onLoad(geometry([0, 0, 0], [10, 20, 50]));
    const mesh = meshOf(viewer, T);
    assert.ok(mesh.material instanceof T.MeshPhongMaterial);
    assert.equal(mesh.material.color.getHexString(), 'ffffff', 'white model');
    assert.equal(mesh.material.specular.getHex(), 0x111111);
    assert.equal(mesh.material.shininess, 200);
    nearAll(mesh.position.toArray(), [-5, -10, -25], 'the file not turned: Y up, centred');
});

test('the colours and switches given in the markup are used', () => {
    const { T, viewer, renderer, controls, loading, geometry } = stlViewer({ dataset: {
        foregroundColor: '#ff8800', backgroundColor: '#123456', autoRotate: 'true', showGrid: 'true' } });

    assert.equal(renderer.clearColor.getHexString(), '123456');
    assert.equal(controls.autoRotate, true);
    const grids = viewer.scene.children.filter((child) => child instanceof T.GridHelper);
    assert.equal(grids.length, 1, 'one grid');
    const grid = grids[0];
    assert.equal(grid.position.y, -20, 'below the model');
    const positions = grid.geometry.attributes.position;
    assert.equal(positions.count, 84, 'twenty divisions: 21 lines each way');
    assert.equal(Math.max(...positions.array), 50, '100 units wide');
    const colours = grid.geometry.attributes.color.array;
    assert.deepEqual([colours[0], colours[1], colours[2]], [0, 1, 0], 'green centre lines');
    assert.deepEqual([colours[12], colours[13], colours[14]], [0, 1, 0], 'green grid lines');

    loading.onLoad(geometry([0, 0, 0], [50, 50, 50]));
    assert.equal(meshOf(viewer, T).material.color.getHexString(), 'ff8800');
});

test('"false" in the markup turns auto-rotation and the grid off', () => {
    const { T, viewer, controls } = stlViewer({ dataset: { autoRotate: 'false', showGrid: 'false' } });
    assert.equal(controls.autoRotate, false);
    assert.equal(viewer.scene.children.some((child) => child instanceof T.GridHelper), false);
});

test('the camera, renderer and controls are set up for the container', () => {
    const { viewer, renderer, controls, container, made } = stlViewer({ width: 800, height: 500 });
    const camera = viewer.camera;

    assert.equal(camera.fov, 60);
    assert.equal(camera.aspect, 1.6, 'the container\'s aspect ratio');
    assert.equal(camera.near, 0.1);
    assert.equal(camera.far, 1000);
    assert.deepEqual(plain(camera.position.toArray()), [0, 0, 100], 'in front until the model loads');

    assert.deepEqual(plain(renderer.options), { antialias: true });
    assert.deepEqual(renderer.size, [800, 500]);
    assert.deepEqual(container.children, [renderer.domElement], 'draws in its container');

    assert.equal(controls.camera, camera);
    assert.equal(controls.domElement, renderer.domElement, 'controlled from the canvas');
    assert.equal(controls.enableDamping, true);
    assert.equal(controls.dampingFactor, 0.25);
    assert.equal(controls.screenSpacePanning, false);
    assert.equal(controls.maxDistance, 500);
    assert.equal(controls.autoRotateSpeed, 1);

    assert.equal(viewer.renderer, renderer);
    assert.equal(viewer.controls, controls);
    assert.equal(made.loads.length, 1);
    assert.equal(made.loads[0].url, '/files/model.stl', 'loads the model of the markup');
});

test('a loaded model is centred, scaled to 50 units and framed', () => {
    const { T, viewer, controls, loading, geometry, element } = stlViewer({ width: 800, height: 500 });
    const box = geometry([10, 20, 30], [20, 70, 40]);
    const before = controls.updates.length;
    loading.onLoad(box);

    assert.equal(element.style.display, 'none', 'its loading message hidden');
    const mesh = meshOf(viewer, T);
    assert.equal(mesh.geometry, box);
    nearAll(mesh.position.toArray(), [-15, -45, -35], 'centred on the origin');
    nearAll(mesh.scale.toArray(), [1, 1, 1], 'already 50 units across');
    assert.deepEqual(plain(mesh.userData.originalBoundingBox.min.toArray()), [10, 20, 30]);
    assert.deepEqual(plain(mesh.userData.originalBoundingBox.max.toArray()), [20, 70, 40]);
    assert.notEqual(mesh.userData.originalBoundingBox, box.boundingBox, 'a copy of its bounding box');

    nearAll(viewer.camera.position.toArray(), [FRAMED_50, FRAMED_50, FRAMED_50], 'framed from above, front right');
    nearAll(controls.updates[before], [FRAMED_50, FRAMED_50, FRAMED_50], 'the controls updated once framed');
    const looking = new T.Vector3(0, 0, -1).applyQuaternion(viewer.camera.quaternion);
    nearAll(looking.toArray(), [-1, -1, -1].map((v) => v / Math.sqrt(3)), 'looking at the origin');
});

test('a model of another size is scaled to 50 units across its largest side', () => {
    const { T, viewer, loading, geometry } = stlViewer();
    loading.onLoad(geometry([0, 0, 0], [4, 10, 2]));
    nearAll(meshOf(viewer, T).scale.toArray(), [5, 5, 5]);
});

// A small part placed away from the file's origin, as CAD exports in millimetres often are
const OFF_ORIGIN = [[100, 0, 0], [110, 10, 10]];

test('a model of another size, away from the origin, is shown centred on the origin', () => {
    const { T, viewer, loading, geometry } = stlViewer();
    loading.onLoad(geometry(...OFF_ORIGIN));

    const mesh = meshOf(viewer, T);
    nearAll(mesh.scale.toArray(), [5, 5, 5], 'scaled to 50 units');
    mesh.updateMatrixWorld();
    const shown = new T.Box3().setFromObject(mesh);
    nearAll(shown.getCenter(new T.Vector3()).toArray(), [0, 0, 0], 'centred where the camera looks');
    nearAll(shown.getSize(new T.Vector3()).toArray(), [50, 50, 50], 'the size it is shown at');
});

test('a model of another size is framed by the size it is shown at, loaded and resized', () => {
    const small = stlViewer({ width: 800, height: 500 });
    small.loading.onLoad(small.geometry(...OFF_ORIGIN));
    const large = stlViewer({ width: 800, height: 500 });
    large.loading.onLoad(large.geometry([0, 0, 0], [400, 100, 200]));

    nearAll(small.viewer.camera.position.toArray(), [FRAMED_50, FRAMED_50, FRAMED_50], 'small, once loaded');
    nearAll(large.viewer.camera.position.toArray(), [FRAMED_50, FRAMED_50, FRAMED_50], 'large, once loaded');

    small.container.clientWidth = 250;
    small.viewer.resize();
    nearAll(small.viewer.camera.position.toArray(), [2 * FRAMED_50, 2 * FRAMED_50, 2 * FRAMED_50], 'resized');
});

test('a container taller than wide moves the camera back to keep the model in view', () => {
    const wide = stlViewer({ width: 800, height: 500 });
    wide.loading.onLoad(wide.geometry([0, 0, 0], [50, 50, 50]));
    const tall = stlViewer({ width: 250, height: 500 });
    const before = tall.controls.updates.length;
    tall.loading.onLoad(tall.geometry([0, 0, 0], [50, 50, 50]));

    nearAll(tall.controls.updates[before], [2 * FRAMED_50, 2 * FRAMED_50, 2 * FRAMED_50], 'at once when loaded');
    nearAll(tall.viewer.camera.position.toArray(), [2 * FRAMED_50, 2 * FRAMED_50, 2 * FRAMED_50]);
    nearAll(wide.viewer.camera.position.toArray(), [FRAMED_50, FRAMED_50, FRAMED_50]);
});

test('resized, the viewer reframes the model for the new shape of its container', () => {
    const { viewer, renderer, controls, container, loading, geometry } = stlViewer({ width: 800, height: 500,
        dataset: { showGrid: 'true' } });
    loading.onLoad(geometry([0, 0, 0], [50, 50, 50]));
    const updates = controls.updates.length;

    container.clientWidth = 250;
    viewer.resize();
    assert.equal(viewer.camera.aspect, 0.5);
    assert.deepEqual(renderer.size, [250, 500]);
    const m = viewer.camera.projectionMatrix.elements;
    near(m[0] / m[5], 2, 'the projection follows the aspect ratio');
    nearAll(viewer.camera.position.toArray(), [2 * FRAMED_50, 2 * FRAMED_50, 2 * FRAMED_50], 'moved back');
    assert.equal(controls.updates.length, updates + 1, 'the controls updated');

    container.clientWidth = 1000;
    viewer.resize();
    nearAll(viewer.camera.position.toArray(), [FRAMED_50, FRAMED_50, FRAMED_50], 'no closer than for a square');
});

test('resized before its model has loaded, the camera stays where it is', () => {
    const { viewer, controls, container, renderer } = stlViewer({ width: 800, height: 500 });
    const updates = controls.updates.length;
    container.clientWidth = 400;
    viewer.resize();
    assert.deepEqual(renderer.size, [400, 500]);
    assert.deepEqual(plain(viewer.camera.position.toArray()), [0, 0, 100]);
    assert.equal(controls.updates.length, updates, 'nor the controls updated');
});

test('a Z-up file is turned before it is centred, without mirroring', () => {
    const { T, viewer, loading, geometry } = stlViewer({ dataset: { stlUpAxis: 'z' } });
    const box = geometry([0, 0, 0], [10, 20, 50]);
    loading.onLoad(box);
    // (x, y, z) -> (x, z, -y): x 0..10, y 0..50, z -20..0
    nearAll(box.boundingBox.min.toArray(), [0, 0, -20]);
    nearAll(box.boundingBox.max.toArray(), [10, 50, 0]);
    nearAll(meshOf(viewer, T).position.toArray(), [-5, -25, 10]);
});

test('an up axis other than z leaves the file as it is', () => {
    for (const stlUpAxis of ['y', 'Z', 'x']) {
        const { T, viewer, loading, geometry } = stlViewer({ dataset: { stlUpAxis } });
        loading.onLoad(geometry([0, 0, 0], [10, 20, 50]));
        nearAll(meshOf(viewer, T).position.toArray(), [-5, -10, -25], stlUpAxis);
    }
});

test('the loading message shows the download\'s progress', () => {
    const { element, loading } = stlViewer();
    loading.onProgress({ lengthComputable: false, loaded: 5, total: 0 });
    assert.equal(element.textContent, undefined, 'nothing to show without a length');
    assert.equal(element.style.display, undefined);

    loading.onProgress({ lengthComputable: true, loaded: 1, total: 3 });
    assert.equal(element.textContent, 'Loading STL model: 33%');
    assert.equal(element.style.display, undefined, 'shown while downloading');
    loading.onProgress({ lengthComputable: true, loaded: 2, total: 3 });
    assert.equal(element.textContent, 'Loading STL model: 67%', 'rounded');
    loading.onProgress({ lengthComputable: true, loaded: 199, total: 200 });
    assert.equal(element.textContent, 'Loading STL model: 100%');
    assert.equal(element.style.display, 'none', 'hidden at 100%');
});

test('a model that fails to load says so in red, and the error is logged', () => {
    const { element, loading, made } = stlViewer();
    const error = new Error('404');
    loading.onError(error);
    assert.equal(element.textContent, 'Error loading STL model. Please verify the file exists.');
    assert.equal(element.style.backgroundColor, 'rgba(255,0,0,0.7)');
    assert.equal(element.style.display, '');
    assert.equal(made.errors.length, 1);
    assert.equal(made.errors[0][1], error);
});

test('without a model URL, the viewer says so and starts nothing', () => {
    const { element, made, viewer } = stlViewer({ url: '' });
    assert.equal(element.textContent, 'Error: Could not load the model');
    assert.equal(viewer, undefined);
    assert.equal(made.renderers.length, 0);
    assert.equal(made.loads.length, 0);
    assert.equal(made.errors.length, 1, 'logged');
    assert.equal(made.errors[0][0], 'STL model URL not found');
});

test('resizing follows the container with a ResizeObserver where there is one', () => {
    const { container, renderer, made } = stlViewer({ resizeObserver: true });
    assert.equal(made.resizeObservers.length, 1);
    assert.equal(made.resizeObservers[0].observed, container);
    assert.deepEqual(made.listeners, [], 'not the window');
    container.clientHeight = 300;
    made.resizeObservers[0].callback([]);
    assert.deepEqual(renderer.size, [800, 300]);
});

test('without a ResizeObserver, resizing follows the window', () => {
    const { container, renderer, made } = stlViewer();
    assert.equal(made.listeners.length, 1);
    assert.equal(made.listeners[0].type, 'resize');
    assert.equal(made.listeners[0].capture, false);
    container.clientWidth = 640;
    made.listeners[0].listener();
    assert.deepEqual(renderer.size, [640, 500]);
});

test('each frame updates the controls and renders the viewer\'s scene with its camera', () => {
    const { viewer, renderer, controls, runFrame } = stlViewer();
    assert.equal(renderer.renders, 1, 'the first frame at once');
    assert.equal(controls.updates.length, 1);
    assert.equal(renderer.rendered[0], viewer.scene);
    assert.equal(renderer.rendered[1], viewer.camera);
    runFrame();
    assert.equal(renderer.renders, 2);
    assert.equal(controls.updates.length, 2, 'for damping and auto-rotation');
});

test('visibility is that of the latest report', () => {
    const { renderer, made, runFrame, container } = stlViewer({ intersection: true });
    const [observer] = made.intersections;
    assert.equal(observer.observed, container);
    observer.callback([{ isIntersecting: true }, { isIntersecting: false }]);
    runFrame();
    runFrame();
    assert.equal(renderer.renders, 1, 'off screen once the last report says so');
    observer.callback([{ isIntersecting: false }, { isIntersecting: true }]);
    assert.equal(renderer.renders, 2, 'back on screen: rendering again at once');
});

test('brightness from data-light-brightness scales the default lights', () => {
    const { viewer } = stlViewer({ lighting: true, dataset: { lightBrightness: '2' } });
    const [ambient, key] = viewer.scene.children;
    near(ambient.intensity, 1.2);
    near(key.intensity, 1.6);
});

const RIG = JSON.stringify({ ambient: { color: '#102030', strength: 0.5 }, lights: [
    { color: '#ff0000', strength: 1, azimuth: 90, elevation: 0 },
    { color: '#00ff00', strength: 1.5, azimuth: 0, elevation: 30 }] });

test('a light rig from data-lights replaces the default lights, aimed from the default view', () => {
    const { T, viewer, loading, geometry } = stlViewer({ lighting: true,
        dataset: { lights: RIG, lightBrightness: '2' } });
    const lights = viewer.scene.children;
    assert.equal(lights.length, 3, 'its ambient light and one per rig light');
    const [ambient, first, second] = lights;
    assert.ok(ambient instanceof T.AmbientLight);
    assert.equal(ambient.color.getHexString(), '102030');
    near(ambient.intensity, 1, 'ambient: strength times brightness');
    assert.ok(first instanceof T.DirectionalLight);
    assert.equal(first.color.getHexString(), 'ff0000');
    near(first.intensity, 2);
    assert.equal(second.color.getHexString(), '00ff00');
    near(second.intensity, 3);
    assert.deepEqual(plain(first.position.toArray()), [0, 0, 1], 'from the front until aimed');

    loading.onLoad(geometry([0, 0, 0], [50, 50, 50]));
    // The camera looks from (1, 1, 1): its side of the model is (1, 0, 1) / sqrt 2, and its right
    // (1, 0, -1) / sqrt 2
    nearAll(first.position.toArray(), [Math.SQRT1_2, 0, -Math.SQRT1_2], '90 degrees to the right');
    const level = Math.cos(Math.PI / 6);
    nearAll(second.position.toArray(), [level * Math.SQRT1_2, 0.5, level * Math.SQRT1_2], 'in front, 30 up');
});

test('a rig in data-lights that is not JSON leaves the default lights', () => {
    const { viewer } = stlViewer({ lighting: true, dataset: { lights: '{not json' } });
    assert.equal(viewer.scene.children.length, 2);
    near(viewer.scene.children[1].intensity, 0.8);
});

test('the lighting controls are told the default lights once the model is framed', () => {
    const { element, made, loading, geometry, viewer } = stlViewer({ lighting: true });
    assert.equal(made.controllers.length, 0, 'not before the model loads');
    loading.onLoad(geometry([0, 0, 0], [50, 50, 50]));
    assert.equal(made.controllers.length, 1);
    const { element: target, options } = made.controllers[0];
    assert.equal(target, element);
    assert.equal(options.lights.length, 2);
    assert.deepEqual(plain(options.lights[0]), { id: 'ambient', kind: 'ambient', color: '#ffffff', strength: 0.6 });
    const key = options.lights[1];
    assert.deepEqual([key.id, key.kind, key.color, key.strength], ['key', 'key', '#ffffff', 0.8]);
    nearAll([key.direction.x, key.direction.y, key.direction.z], [0, Math.SQRT1_2, Math.SQRT1_2]);
    nearAll([options.back.x, options.back.z], [Math.SQRT1_2, Math.SQRT1_2], 'the camera\'s side');
    assert.equal(options.leftHanded, false);
    assert.equal(options.mode, 'model', 'fixed to the model by default');
    assert.equal(viewer.scene.children[1].position.x, 0, 'the default lights are not re-aimed');
});

test('the lighting controls are told the rig\'s lights by number', () => {
    const { made, loading, geometry } = stlViewer({ lighting: true, dataset: { lights: RIG } });
    loading.onLoad(geometry([0, 0, 0], [50, 50, 50]));
    const lights = made.controllers[0].options.lights;
    assert.deepEqual(plain(lights.map((l) => [l.id, l.kind, l.color])),
        [['ambient', 'ambient', '#102030'], ['light1', 'light', '#ff0000'], ['light2', 'light', '#00ff00']]);
    near(lights[0].strength, 0.5);
    near(lights[1].strength, 1);
    near(lights[2].strength, 1.5);
    nearAll([lights[1].direction.x, lights[1].direction.y, lights[1].direction.z],
        [Math.SQRT1_2, 0, -Math.SQRT1_2], 'as aimed');
    assert.equal('direction' in lights[0], false, 'no direction for the ambient light');
});

test('data-lighting-mode "viewer" fixes the lighting to the viewer; anything else to the model', () => {
    for (const [lightingMode, mode] of [['viewer', 'viewer'], ['model', 'model'], ['camera', 'model']]) {
        const { made, loading, geometry } = stlViewer({ lighting: true, dataset: { lightingMode } });
        loading.onLoad(geometry([0, 0, 0], [50, 50, 50]));
        assert.equal(made.controllers[0].options.mode, mode, lightingMode);
    }
});

test('the lighting controls change, aim and follow the viewer\'s lights', () => {
    const { T, made, loading, geometry, viewer, runFrame } = stlViewer({ lighting: true });
    loading.onLoad(geometry([0, 0, 0], [50, 50, 50]));
    const { options } = made.controllers[0];
    const [ambient, key] = viewer.scene.children;

    options.set({ id: 'key', color: '#336699', strength: 2.5 });
    assert.equal(key.color.getHexString(), '336699');
    assert.equal(key.intensity, 2.5);
    options.set({ id: 'ambient', color: '#010203', strength: 0.1 });
    assert.equal(ambient.color.getHexString(), '010203');
    assert.equal(ambient.intensity, 0.1);

    const quarter = new T.Quaternion().setFromAxisAngle(new T.Vector3(0, 1, 0), Math.PI / 2);
    options.place([{ id: 'ambient' }, { id: 'key', direction: { x: 1, y: 0, z: 0 } }], quarter);
    nearAll(key.position.toArray(), [0, 0, -1], 'turned by the frame');
    assert.deepEqual(plain(ambient.position.toArray()), [0, 0, 0], 'the ambient light has no direction');

    let followed = 0;
    options.follow(() => followed++);
    runFrame();
    runFrame();
    assert.equal(followed, 2, 'each frame');
    options.follow(null);
    runFrame();
    assert.equal(followed, 2, 'until stopped');
});

test('the lighting controls turn with three.js quaternions', () => {
    const { T, made, loading, geometry, viewer } = stlViewer({ lighting: true });
    loading.onLoad(geometry([0, 0, 0], [50, 50, 50]));
    const { turns } = made.controllers[0].options;
    const aboutY = new T.Quaternion().setFromAxisAngle(new T.Vector3(0, 1, 0), Math.PI / 2);
    const aboutX = new T.Quaternion().setFromAxisAngle(new T.Vector3(1, 0, 0), Math.PI / 2);
    const x = { x: 1, y: 0, z: 0 };
    const vector = (v) => [v.x, v.y, v.z];

    nearAll(vector(turns.apply(turns.identity(), { x: 1, y: 2, z: 3 })), [1, 2, 3], 'identity');
    nearAll(vector(turns.apply(aboutY, x)), [0, 0, -1], 'apply');
    nearAll(vector(turns.apply(turns.then(aboutY, aboutX), x)), [0, 1, 0], 'first, then second');
    nearAll(vector(turns.apply(turns.invert(aboutY), turns.apply(aboutY, { x: 1, y: 2, z: 3 }))), [1, 2, 3],
        'invert');
    const copy = turns.clone(aboutY);
    assert.notEqual(copy, aboutY);
    assert.deepEqual(plain(copy.toArray()), plain(aboutY.toArray()));
    turns.invert(aboutY);
    turns.then(aboutY, aboutX);
    nearAll(aboutY.toArray(), [0, Math.SQRT1_2, 0, Math.SQRT1_2], 'the turns given are not changed');
    nearAll(aboutX.toArray(), [Math.SQRT1_2, 0, 0, Math.SQRT1_2]);

    const start = turns.camera();
    assert.notEqual(start, viewer.camera.quaternion, 'a copy of the camera\'s orientation');
    nearAll(start.toArray(), viewer.camera.quaternion.toArray());
    nearAll(vector(turns.apply(turns.since(start), x)), [1, 0, 0], 'no turn yet');
    viewer.camera.quaternion.premultiply(aboutY);
    nearAll(vector(turns.apply(turns.since(start), x)), [0, 0, -1], 'the camera\'s turn since');
    nearAll(start.toArray(), turns.clone(start).toArray());
});

test('the viewers start once the DOM has loaded', () => {
    assert.equal(stlViewer().made.documentEvent, 'DOMContentLoaded');
});

test('a viewer that cannot start shows why in red, and logs the error', () => {
    const { element, made } = stlViewer({ failRenderer: true });
    assert.equal(element.textContent, 'Error: Could not show the model');
    assert.equal(element.style.backgroundColor, 'rgba(255,0,0,0.7)');
    assert.equal(made.errors.length, 1);
    assert.equal(made.errors[0][0], 'Error starting the STL viewer');
    assert.equal(made.errors[0][1].message, 'Error creating WebGL context.');
});

test('a container resized while the model downloads is followed once it has loaded', () => {
    const { viewer, renderer, container, loading, geometry } = stlViewer({ width: 800, height: 500 });
    container.clientWidth = 250;
    loading.onLoad(geometry([0, 0, 0], [50, 50, 50]));
    assert.equal(viewer.camera.aspect, 0.5);
    assert.deepEqual(plain(renderer.size), [250, 500]);
    nearAll(viewer.camera.position.toArray(), [2 * FRAMED_50, 2 * FRAMED_50, 2 * FRAMED_50]);
});

test('resized, the camera is turned back to look at the model', () => {
    const { T, viewer, loading, geometry } = stlViewer();
    loading.onLoad(geometry([0, 0, 0], [50, 50, 50]));
    viewer.camera.lookAt(100, 0, 0);
    viewer.resize();
    const looking = new T.Vector3(0, 0, -1).applyQuaternion(viewer.camera.quaternion);
    nearAll(looking.toArray(), [-1, -1, -1].map((v) => v / Math.sqrt(3)), 'looking at the origin');
});
