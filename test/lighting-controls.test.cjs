// Run with: node --test test/lighting-controls.test.cjs
'use strict';

const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { test } = require('node:test');
const { inspect } = require('node:util');
const { runInNewContext } = require('node:vm');

const source = readFileSync(join(__dirname, '../asset/js/lighting-controls.js'), 'utf8');

/*
 * A small DOM, only as much as lighting-controls.js uses: elements with attributes, dataset,
 * classes and children; querySelector(All), closest and matches for simple selectors (tag, #id,
 * .class, [attribute] and [attribute="value"], :active, joined by spaces); templates whose content
 * is apart from the document; listeners; and range inputs that keep their value within min and
 * max, as a browser does.
 */

const camel = (name) => name.replace(/-([a-z])/g, (m, c) => c.toUpperCase());
const PROPERTIES = ['id', 'type', 'value', 'max', 'min', 'step', 'title'];

class Element {
    constructor(document, tag) {
        this.ownerDocument = document;
        this.tagName = tag.toUpperCase();
        this.attributes = {};
        this.dataset = {};
        this.classes = new Set();
        this.children = [];
        this.parentNode = null;
        this.listeners = [];
        this.hidden = false;
        this.active = false;
        this.text = '';
        this.id = '';
        this.type = '';
        this.title = '';
        this.min = '';
        this.max = '';
        this.step = '';
        this.raw = '';
        this.checked = false;
        if (this.tagName === 'TEMPLATE') {
            this.content = { firstElementChild: null };
        }
    }

    get value() {
        return this.raw;
    }

    set value(value) {
        let text = String(value);
        if (this.type === 'range' && text !== '') {
            const number = Math.min(Number(this.max), Math.max(Number(this.min), Number(text)));
            text = String(number);
        }
        this.raw = text;
    }

    get textContent() {
        return this.text + this.children.map((child) => child.textContent).join('');
    }

    set textContent(text) {
        this.children.forEach((child) => { child.parentNode = null; });
        this.children = [];
        this.text = String(text);
    }

    setAttribute(name, value) {
        value = String(value);
        if (name.startsWith('data-')) {
            this.dataset[camel(name.slice(5))] = value;
        } else if (name === 'class') {
            value.split(/\s+/).filter(Boolean).forEach((c) => this.classes.add(c));
        } else if (name === 'hidden') {
            this.hidden = true;
        } else if (PROPERTIES.includes(name)) {
            this[name] = value;
        } else {
            this.attributes[name] = value;
        }
    }

    getAttribute(name) {
        if (name.startsWith('data-')) {
            const key = camel(name.slice(5));
            return key in this.dataset ? this.dataset[key] : null;
        }
        if (name === 'class') {
            return [...this.classes].join(' ');
        }
        if (name === 'hidden') {
            return this.hidden ? '' : null;
        }
        if (PROPERTIES.includes(name)) {
            return this[name] === '' ? null : this[name];
        }
        return name in this.attributes ? this.attributes[name] : null;
    }

    hasAttribute(name) {
        return this.getAttribute(name) !== null;
    }

    appendChild(child) {
        if (child.parentNode) {
            child.remove();
        }
        child.parentNode = this;
        this.children.push(child);
        return child;
    }

    remove() {
        if (this.parentNode) {
            const siblings = this.parentNode.children;
            siblings.splice(siblings.indexOf(this), 1);
            this.parentNode = null;
        }
    }

    replaceWith(other) {
        const siblings = this.parentNode.children;
        siblings[siblings.indexOf(this)] = other;
        other.parentNode = this.parentNode;
        this.parentNode = null;
    }

    get nextElementSibling() {
        if (!this.parentNode) {
            return null;
        }
        const siblings = this.parentNode.children;
        return siblings[siblings.indexOf(this) + 1] || null;
    }

    cloneNode(deep) {
        const clone = new Element(this.ownerDocument, this.tagName);
        clone.attributes = Object.assign({}, this.attributes);
        clone.dataset = Object.assign({}, this.dataset);
        clone.classes = new Set(this.classes);
        ['hidden', 'text', 'id', 'type', 'title', 'min', 'max', 'step', 'raw', 'checked']
            .forEach((key) => { clone[key] = this[key]; });
        if (deep) {
            this.children.forEach((child) => clone.appendChild(child.cloneNode(true)));
        }
        return clone;
    }

    contains(node) {
        for (let n = node; n; n = n.parentNode) {
            if (n === this) {
                return true;
            }
        }
        return false;
    }

    descendants() {
        return this.children.flatMap((child) => [child].concat(child.descendants()));
    }

    matchesCompound(compound) {
        const parts = compound.match(/^[a-z-]+|#(?:[\w-]|\\.)+|\.[\w-]+|\[[^\]]+\]|:[\w-]+/gi);
        if (!parts || parts.join('') !== compound) {
            throw new Error('Unsupported selector: ' + compound);
        }
        return parts.every((part) => {
            if (part[0] === '#') {
                return this.id === part.slice(1).replace(/\\(.)/g, '$1');
            }
            if (part[0] === '.') {
                return this.classes.has(part.slice(1));
            }
            if (part[0] === ':') {
                if (part !== ':active') {
                    throw new Error('Unsupported pseudo-class: ' + part);
                }
                return this.active;
            }
            if (part[0] === '[') {
                const m = /^\[([\w-]+)(?:="([^"]*)")?\]$/.exec(part);
                if (!m) {
                    throw new Error('Unsupported attribute selector: ' + part);
                }
                const value = this.getAttribute(m[1]);
                return m[2] === undefined ? value !== null : value === m[2];
            }
            return this.tagName === part.toUpperCase();
        });
    }

    matches(selector) {
        const compounds = selector.trim().split(/\s+/);
        if (!this.matchesCompound(compounds[compounds.length - 1])) {
            return false;
        }
        let i = compounds.length - 2;
        for (let n = this.parentNode; n && i >= 0; n = n.parentNode) {
            if (n.matchesCompound && n.matchesCompound(compounds[i])) {
                i--;
            }
        }
        return i < 0;
    }

    closest(selector) {
        for (let n = this; n && n.matches; n = n.parentNode) {
            if (n.matches(selector)) {
                return n;
            }
        }
        return null;
    }

    querySelectorAll(selector) {
        if (!selector) {
            throw new Error('Empty selector');
        }
        return this.descendants().filter((e) => e.matches(selector));
    }

    querySelector(selector) {
        return this.querySelectorAll(selector)[0] || null;
    }

    addEventListener(type, listener, options) {
        this.listeners.push({ type, listener, options });
    }

    dispatchEvent(event) {
        if (!event.target) {
            event.target = this;
        }
        this.listeners.filter((l) => l.type === event.type).forEach((l) => l.listener.call(this, event));
        return !event.defaultPrevented;
    }

    focus() {
        this.ownerDocument.activeElement = this;
    }

    /** A short name in assertion messages, rather than the whole page through parentNode */
    [inspect.custom]() {
        return '<' + this.tagName.toLowerCase() + [...this.classes].map((c) => '.' + c).join('') + '>';
    }
}

class Event {
    constructor(type, init) {
        this.type = type;
        Object.assign(this, init || {});
        this.defaultPrevented = false;
    }

    preventDefault() {
        this.defaultPrevented = true;
    }
}

class CustomEvent extends Event {
    constructor(type, init) {
        super(type);
        this.detail = init ? init.detail : null;
    }
}

function makeDocument(readyState) {
    const root = new Element(null, 'html');
    const document = {
        readyState: readyState || 'complete',
        activeElement: null,
        root,
        listeners: [],
        createElement: (tag) => new Element(document, tag),
        getElementById: (id) => root.descendants().find((e) => e.id === id) || null,
        querySelectorAll: (selector) => root.querySelectorAll(selector),
        querySelector: (selector) => root.querySelector(selector),
        addEventListener(type, listener, options) {
            document.listeners.push({ type, listener, options });
        },
        dispatchEvent(event) {
            document.listeners.filter((l) => l.type === event.type).forEach((l) => l.listener(event));
        }
    };
    root.ownerDocument = document;
    return document;
}

/** h(document, 'tag.class#id', { attributes }, children) */
function h(document, spec, attributes, children) {
    const [, tag, rest] = /^([a-z-]+)(.*)$/.exec(spec);
    const element = document.createElement(tag);
    (rest.match(/[.#][\w-]+/g) || []).forEach((part) => {
        if (part[0] === '.') {
            element.classes.add(part.slice(1));
        } else {
            element.id = part.slice(1);
        }
    });
    Object.entries(attributes || {}).forEach(([name, value]) => element.setAttribute(name, value));
    (children || []).forEach((child) => element.appendChild(child));
    return element;
}

const NAMES = {
    'name-ambient': 'Ambient light',
    'name-light': 'Light %d',
    'name-key': 'Key light',
    'name-sky': 'Sky light',
    'name-point': 'Point light',
    'name-environment': 'Environment'
};

/** The panel's template row, as Abstract3DRenderer::renderLightingControls writes it */
function makeTemplate(document) {
    const range = (property, min, max, step, extra) => [
        h(document, 'input', Object.assign({ type: 'range', min, max, step, 'data-property': property }, extra)),
        h(document, 'output')
    ];
    const template = h(document, 'template');
    template.content.firstElementChild = h(document, 'div.threedviewer-lighting-light', { role: 'group' }, [
        h(document, 'div.threedviewer-lighting-row', {}, [
            h(document, 'input', { type: 'color', 'data-property': 'color', 'aria-label': 'Colour' }),
            h(document, 'span.threedviewer-lighting-name'),
            ...range('strength', 0, 3, 0.05, { 'aria-label': 'Strength' }),
            h(document, 'button.threedviewer-lighting-more', { type: 'button', 'aria-expanded': 'false' })
        ]),
        h(document, 'div.threedviewer-lighting-details', { hidden: '' }, [
            h(document, 'label.threedviewer-lighting-control', {}, [
                h(document, 'span'),
                h(document, 'input', { type: 'color', 'data-property': 'groundColor' })
            ]),
            h(document, 'label.threedviewer-lighting-control', {}, [h(document, 'span'), ...range('azimuth', -180, 180, 1)]),
            h(document, 'label.threedviewer-lighting-control', {}, [h(document, 'span'), ...range('elevation', -90, 90, 1)])
        ])
    ]);
    return template;
}

/**
 * A GLB viewer's stage with lighting controls: the viewer element, the toolbar with the
 * (hidden) lighting button, and the (hidden) panel for it.
 */
function makeStage(document, id, options) {
    const opts = options || {};
    const panelId = 'threedviewer-lighting-' + id;
    const viewer = h(document, 'model-viewer', { id });
    const toggle = h(document, 'button.threedviewer-lighting-toggle', {
        type: 'button', hidden: '', 'aria-expanded': 'false', 'aria-controls': panelId
    });
    const names = {};
    Object.entries(opts.names || NAMES).forEach(([key, value]) => { names['data-' + key] = value; });
    const panelChildren = [
        h(document, 'div.threedviewer-lighting-head', {}, [
            h(document, 'span.threedviewer-lighting-title'),
            opts.noReset ? null : h(document, 'button.threedviewer-lighting-reset', { type: 'button' }),
            opts.noClose ? null : h(document, 'button.threedviewer-lighting-close', { type: 'button' })
        ].filter(Boolean)),
        h(document, 'fieldset.threedviewer-lighting-mode', {}, [
            h(document, 'label', {}, [h(document, 'input', { type: 'radio', name: 'mode-' + id, value: 'model' })]),
            h(document, 'label', {}, [h(document, 'input', { type: 'radio', name: 'mode-' + id, value: 'viewer' })])
        ]),
        opts.noList ? null : h(document, 'div.threedviewer-lighting-lights'),
        opts.noTemplate ? null : makeTemplate(document)
    ].filter(Boolean);
    const panel = h(document, 'div.threedviewer-lighting', Object.assign({
        id: panelId, hidden: '', role: 'group', 'data-threedviewer-target': opts.target || id
    }, names), panelChildren);
    const stage = h(document, 'div.threedviewer-model-stage', {}, [
        opts.noViewer ? null : viewer,
        h(document, 'div.threedviewer-control.threedviewer-fullscreen', {}, [
            h(document, 'button', { type: 'button' }),
            opts.noToggle ? null : toggle
        ].filter(Boolean)),
        panel
    ].filter(Boolean));
    return { stage, viewer, toggle, panel };
}

function load(document, css) {
    const context = { document, CustomEvent, console };
    context.window = context;
    if (css !== false) {
        context.CSS = { escape: (s) => String(s).replace(/[^\w-]/g, (c) => '\\' + c) };
    }
    runInNewContext(source, context);
}

/** A viewer's lights as lighting-rig.js reports them (threedviewer:lighting-ready) */
function rig() {
    return {
        mode: 'model',
        lights: [
            { id: 'ambient', kind: 'ambient', color: '#ffffff', strength: 0.5 },
            { id: 'light-1', kind: 'light', color: '#ff0000', strength: 1, azimuth: 45, elevation: 30 },
            { id: 'light-2', kind: 'light', color: '#00ff00', strength: 2.25, azimuth: -90, elevation: -10 }
        ]
    };
}

/** A page with one viewer whose lights have been reported */
function setup(detail, options) {
    const document = makeDocument();
    const parts = makeStage(document, 'threedviewer-model-1', options);
    document.root.appendChild(parts.stage);
    load(document);
    const sent = [];
    const panelEvents = [];
    parts.viewer.addEventListener('threedviewer:lighting', (e) => sent.push(e.detail));
    parts.viewer.addEventListener('threedviewer:lighting-panel', (e) => panelEvents.push(e.detail));
    if (detail !== null) {
        parts.viewer.dispatchEvent(new CustomEvent('threedviewer:lighting-ready', { detail: detail || rig() }));
    }
    return Object.assign({ document, sent, panelEvents }, parts);
}

const rows = (panel) => panel.querySelectorAll('.threedviewer-lighting-light');
const control = (row, property) => row.querySelector('[data-property="' + property + '"]');
const shown = (row, property) => control(row, property).nextElementSibling.textContent;
/*
 * Element identity, compared without node:assert's own description of the elements, which walks
 * the whole page through parentNode and ownerDocument
 */
function same(actual, expected, message) {
    assert.ok(actual === expected, message || `${inspect(actual)} is not ${inspect(expected)}`);
}

function differ(actual, expected, message) {
    assert.ok(actual !== expected, message || `${inspect(actual)} is ${inspect(expected)}`);
}

const plain = (value) => JSON.parse(JSON.stringify(value));

function input(element, value) {
    element.value = value;
    element.dispatchEvent(new Event('input'));
}

function pointer(document, type, target, x, y) {
    document.dispatchEvent(new Event(type, { target, clientX: x, clientY: y }));
}

// Building the rows

test('Until the viewer reports its lights, the button stays hidden and the panel empty', () => {
    const page = setup(null);
    assert.equal(page.toggle.hidden, true);
    assert.equal(rows(page.panel).length, 0);
    assert.equal(page.panel.dataset.lightingControlsReady, 'true');
});

test('Reported lights: a row per light, in order, and the button shown', () => {
    const page = setup();
    assert.equal(page.toggle.hidden, false);
    assert.equal(page.panel.hidden, true, 'the panel itself stays closed');
    const list = rows(page.panel);
    assert.equal(list.length, 3);
    const names = list.map((row) => row.querySelector('.threedviewer-lighting-name').textContent);
    assert.deepEqual(names, ['Ambient light', 'Light 1', 'Light 2']);
    list.forEach((row, i) => {
        assert.equal(row.getAttribute('aria-label'), names[i], 'the row is named for assistive technology');
        assert.equal(row.querySelector('.threedviewer-lighting-name').title, names[i], 'and titled for a cut name');
        same(row.parentNode, page.panel.querySelector('.threedviewer-lighting-lights'));
    });
});

test('Names come from the page; rig lights are numbered among themselves only', () => {
    const page = setup({
        mode: 'model',
        lights: [
            { id: 'a', kind: 'light', strength: 1 },
            { id: 'b', kind: 'key', strength: 1 },
            { id: 'c', kind: 'light', strength: 1 },
            { id: 'd', kind: 'sky', strength: 1 },
            { id: 'e', kind: 'point', strength: 1 },
            { id: 'f', kind: 'environment', strength: 1 },
            { id: 'g', kind: 'ambient', strength: 1 }
        ]
    });
    const names = rows(page.panel).map((row) => row.querySelector('.threedviewer-lighting-name').textContent);
    assert.deepEqual(names, ['Light 1', 'Key light', 'Light 2', 'Sky light', 'Point light', 'Environment', 'Ambient light']);
});

test('A kind the page has no name for is shown by its kind', () => {
    const page = setup({ mode: 'model', lights: [{ id: 'x', kind: 'spot', strength: 1 }] });
    assert.equal(rows(page.panel)[0].querySelector('.threedviewer-lighting-name').textContent, 'spot');
});

test('Each control starts at its light\'s value, angles shown in degrees and strength bare', () => {
    const page = setup();
    const row = rows(page.panel)[1];
    assert.equal(control(row, 'color').value, '#ff0000');
    assert.equal(control(row, 'strength').value, '1');
    assert.equal(control(row, 'azimuth').value, '45');
    assert.equal(control(row, 'elevation').value, '30');
    assert.equal(shown(row, 'strength'), '1');
    assert.equal(shown(row, 'azimuth'), '45°');
    assert.equal(shown(row, 'elevation'), '30°');
    assert.equal(row.querySelector('.threedviewer-lighting-name').textContent, 'Light 1',
        'the colour input\'s neighbour is the name, not an output: it keeps the name');
    const negative = rows(page.panel)[2];
    assert.equal(shown(negative, 'azimuth'), '-90°');
    assert.equal(shown(negative, 'elevation'), '-10°');
    assert.equal(shown(negative, 'strength'), '2.25');
});

test('A strength past the slider\'s end lengthens the slider rather than lowering the light', () => {
    const page = setup({ mode: 'model', lights: [
        { id: 'a', kind: 'light', strength: 4.2 },
        { id: 'b', kind: 'light', strength: 3 },
        { id: 'c', kind: 'light', strength: 2 }
    ] });
    const [past, end, within] = rows(page.panel).map((row) => control(row, 'strength'));
    assert.equal(past.max, '5');
    assert.equal(past.value, '4.2');
    assert.equal(shown(rows(page.panel)[0], 'strength'), '4.2');
    assert.equal(Number(end.max), 3);
    assert.equal(end.value, '3');
    assert.equal(Number(within.max), 3, 'a slider is lengthened only when it must be');
});

test('A light without direction keeps its row\'s columns but has no details to open', () => {
    const page = setup();
    const row = rows(page.panel)[0];
    same(row.querySelector('.threedviewer-lighting-details'), null);
    same(row.querySelector('.threedviewer-lighting-more'), null);
    const columns = row.querySelector('.threedviewer-lighting-row').children;
    assert.equal(columns.length, 5, 'the button\'s place is kept');
    assert.equal(columns[4].tagName, 'SPAN');
});

test('A value the light does not have: its detail control goes; a row control leaves a gap', () => {
    const page = setup({ mode: 'model', lights: [
        { id: 'environment', kind: 'environment', strength: 1 },
        { id: 'sky', kind: 'sky', color: '#ffffff', groundColor: '#334455', strength: 1 }
    ] });
    const [environment, sky] = rows(page.panel);
    const columns = environment.querySelector('.threedviewer-lighting-row').children;
    assert.deepEqual(columns.map((c) => c.tagName), ['SPAN', 'SPAN', 'INPUT', 'OUTPUT', 'SPAN']);
    same(control(environment, 'color'), null);
    assert.equal(columns[1].textContent, 'Environment');

    // The sky light has a ground colour but no direction: only that control is in its details
    differ(sky.querySelector('.threedviewer-lighting-details'), null);
    assert.equal(control(sky, 'groundColor').value, '#334455');
    same(control(sky, 'azimuth'), null);
    same(control(sky, 'elevation'), null);
    assert.equal(sky.querySelectorAll('.threedviewer-lighting-control').length, 1);
});

test('A row control without an output beside it is replaced alone', () => {
    const page = setup({ mode: 'model', lights: [{ id: 'x', kind: 'point', color: '#123456' }] });
    const columns = rows(page.panel)[0].querySelector('.threedviewer-lighting-row').children;
    assert.deepEqual(columns.map((c) => c.tagName), ['INPUT', 'SPAN', 'SPAN', 'SPAN', 'SPAN']);
    assert.equal(columns[1].textContent, 'Point light', 'the name beside the colour is kept');
});

test('The first light with a direction starts open; the others closed', () => {
    const page = setup();
    const [, first, second] = rows(page.panel);
    const more = (row) => row.querySelector('.threedviewer-lighting-more');
    const details = (row) => row.querySelector('.threedviewer-lighting-details');
    assert.equal(more(first).getAttribute('aria-expanded'), 'true');
    assert.equal(details(first).hidden, false);
    assert.equal(more(second).getAttribute('aria-expanded'), 'false');
    assert.equal(details(second).hidden, true);
});

test('No light with a direction: nothing is open', () => {
    const page = setup({ mode: 'model', lights: [{ id: 'ambient', kind: 'ambient', color: '#ffffff', strength: 1 }] });
    same(page.panel.querySelector('.threedviewer-lighting-more'), null);
});

test('Opening a light\'s details closes any other\'s; opening it again closes it', () => {
    const page = setup();
    const [, first, second] = rows(page.panel);
    const more = (row) => row.querySelector('.threedviewer-lighting-more');
    const details = (row) => row.querySelector('.threedviewer-lighting-details');
    more(second).dispatchEvent(new Event('click'));
    assert.equal(more(second).getAttribute('aria-expanded'), 'true');
    assert.equal(details(second).hidden, false);
    assert.equal(more(first).getAttribute('aria-expanded'), 'false');
    assert.equal(details(first).hidden, true);
    more(second).dispatchEvent(new Event('click'));
    assert.equal(more(second).getAttribute('aria-expanded'), 'false');
    assert.equal(details(second).hidden, true);
    assert.equal(details(first).hidden, true, 'closing one opens no other');
    more(first).dispatchEvent(new Event('click'));
    assert.equal(more(first).getAttribute('aria-expanded'), 'true');
    assert.equal(details(first).hidden, false);
});

test('The mode radios start at the viewer\'s mode', () => {
    const detail = rig();
    detail.mode = 'viewer';
    const page = setup(detail);
    const radios = page.panel.querySelectorAll('.threedviewer-lighting-mode input');
    assert.deepEqual(radios.map((r) => [r.value, r.checked]), [['model', false], ['viewer', true]]);
});

test('A second report from the viewer rebuilds the rows instead of adding to them', () => {
    const page = setup();
    page.viewer.dispatchEvent(new CustomEvent('threedviewer:lighting-ready', {
        detail: { mode: 'viewer', lights: [{ id: 'k', kind: 'key', color: '#ffffff', strength: 1, azimuth: 0, elevation: 0 }] }
    }));
    assert.equal(rows(page.panel).length, 1);
    assert.equal(rows(page.panel)[0].querySelector('.threedviewer-lighting-name').textContent, 'Key light');
    input(control(rows(page.panel)[0], 'strength'), '2');
    assert.equal(page.sent.at(-1).mode, 'viewer');
    assert.deepEqual(plain(page.sent.at(-1).lights), [
        { id: 'k', kind: 'key', color: '#ffffff', strength: 2, azimuth: 0, elevation: 0 }
    ]);
});

// Changes

test('Moving a slider sends the whole state, the value as a number, and shows it', () => {
    const page = setup();
    const row = rows(page.panel)[1];
    input(control(row, 'azimuth'), '-120');
    assert.equal(page.sent.length, 1);
    const expected = rig();
    expected.lights[1].azimuth = -120;
    assert.deepEqual(plain(page.sent[0]), expected);
    assert.equal(typeof page.sent[0].lights[1].azimuth, 'number');
    assert.equal(shown(row, 'azimuth'), '-120°');

    input(control(row, 'strength'), '1.75');
    assert.equal(page.sent[1].lights[1].strength, 1.75);
    assert.equal(page.sent[1].lights[1].azimuth, -120, 'earlier changes are kept');
    assert.equal(shown(row, 'strength'), '1.75');
    assert.equal(page.sent[1].reset, undefined);
});

test('Picking a colour sends it as the colour string', () => {
    const page = setup({ mode: 'model', lights: [
        { id: 'sky', kind: 'sky', color: '#ffffff', groundColor: '#000000', strength: 1 }
    ] });
    const row = rows(page.panel)[0];
    input(control(row, 'color'), '#abcdef');
    assert.equal(page.sent[0].lights[0].color, '#abcdef');
    input(control(row, 'groundColor'), '#102030');
    assert.equal(page.sent[1].lights[0].groundColor, '#102030');
    assert.equal(page.sent[1].lights[0].color, '#abcdef');
    assert.equal(row.querySelector('.threedviewer-lighting-name').textContent, 'Sky light');
});

test('Each change sends its own copy, and the reported lights are left as they were', () => {
    const detail = rig();
    const page = setup(detail);
    const row = rows(page.panel)[1];
    input(control(row, 'elevation'), '10');
    page.sent[0].lights[1].elevation = 99;
    page.sent[0].mode = 'changed';
    input(control(row, 'strength'), '2');
    assert.equal(page.sent[1].lights[1].elevation, 10);
    assert.equal(page.sent[1].mode, 'model');
    assert.deepEqual(plain(detail), rig(), 'the viewer\'s report is not changed under it');
    assert.notEqual(page.sent[0], page.sent[1]);
});

test('Switching the mode sends it with the lights', () => {
    const page = setup();
    const [model, viewer] = page.panel.querySelectorAll('.threedviewer-lighting-mode input');
    viewer.checked = true;
    model.checked = false;
    viewer.dispatchEvent(new Event('change'));
    assert.equal(page.sent.length, 1);
    assert.equal(page.sent[0].mode, 'viewer');
    assert.deepEqual(plain(page.sent[0].lights), rig().lights);
    input(control(rows(page.panel)[1], 'strength'), '2');
    assert.equal(page.sent[1].mode, 'viewer', 'the mode is kept for later changes');
});

test('A change event from a radio being unchecked sends nothing', () => {
    const page = setup();
    const [model] = page.panel.querySelectorAll('.threedviewer-lighting-mode input');
    model.checked = false;
    model.dispatchEvent(new Event('change'));
    assert.equal(page.sent.length, 0);
});

test('Before the lights are reported, the mode and Reset do nothing', () => {
    const page = setup(null);
    const [, viewer] = page.panel.querySelectorAll('.threedviewer-lighting-mode input');
    viewer.checked = true;
    assert.doesNotThrow(() => viewer.dispatchEvent(new Event('change')));
    assert.doesNotThrow(() => page.panel.querySelector('.threedviewer-lighting-reset').dispatchEvent(new Event('click')));
    assert.equal(page.sent.length, 0);
    assert.equal(rows(page.panel).length, 0);
});

// Reset

test('Reset restores the page\'s lighting, controls included, and says it is a reset', () => {
    const page = setup();
    const [model, viewer] = page.panel.querySelectorAll('.threedviewer-lighting-mode input');
    input(control(rows(page.panel)[1], 'azimuth'), '100');
    input(control(rows(page.panel)[0], 'color'), '#000000');
    viewer.checked = true;
    model.checked = false;
    viewer.dispatchEvent(new Event('change'));
    // The second light's details were opened by hand
    rows(page.panel)[2].querySelector('.threedviewer-lighting-more').dispatchEvent(new Event('click'));

    page.panel.querySelector('.threedviewer-lighting-reset').dispatchEvent(new Event('click'));
    const last = page.sent.at(-1);
    assert.equal(last.reset, true);
    const expected = Object.assign(rig(), { reset: true });
    assert.deepEqual(plain(last), expected);

    const list = rows(page.panel);
    assert.equal(list.length, 3, 'rebuilt, not added to');
    assert.equal(control(list[1], 'azimuth').value, '45');
    assert.equal(shown(list[1], 'azimuth'), '45°');
    assert.equal(control(list[0], 'color').value, '#ffffff');
    assert.equal(model.checked, true);
    assert.equal(viewer.checked, false);
    assert.equal(list[1].querySelector('.threedviewer-lighting-more').getAttribute('aria-expanded'), 'true');
    assert.equal(list[2].querySelector('.threedviewer-lighting-more').getAttribute('aria-expanded'), 'false');
});

test('After a reset, changes start again from the page\'s lighting, and a second reset still restores it', () => {
    const page = setup();
    page.panel.querySelector('.threedviewer-lighting-reset').dispatchEvent(new Event('click'));
    input(control(rows(page.panel)[2], 'strength'), '0.5');
    const expected = rig();
    expected.lights[2].strength = 0.5;
    assert.deepEqual(plain(page.sent.at(-1)), expected);
    assert.equal(page.sent.at(-1).reset, undefined, 'only the reset itself is marked');
    page.panel.querySelector('.threedviewer-lighting-reset').dispatchEvent(new Event('click'));
    assert.deepEqual(plain(page.sent.at(-1)), Object.assign(rig(), { reset: true }));
    assert.equal(control(rows(page.panel)[2], 'strength').value, '2.25');
});

test('A panel without Reset or Close buttons still works', () => {
    const page = setup(undefined, { noReset: true, noClose: true });
    assert.equal(rows(page.panel).length, 3);
    page.toggle.dispatchEvent(new Event('click'));
    assert.equal(page.panel.hidden, false);
});

// Opening and closing

test('The button opens and closes the panel, keeping aria-expanded and the viewer told', () => {
    const page = setup();
    page.toggle.dispatchEvent(new Event('click'));
    assert.equal(page.panel.hidden, false);
    assert.equal(page.toggle.getAttribute('aria-expanded'), 'true');
    assert.deepEqual(plain(page.panelEvents), [{ open: true }]);
    page.toggle.dispatchEvent(new Event('click'));
    assert.equal(page.panel.hidden, true);
    assert.equal(page.toggle.getAttribute('aria-expanded'), 'false');
    assert.deepEqual(plain(page.panelEvents), [{ open: true }, { open: false }]);
});

test('Close closes the panel and returns focus to the button', () => {
    const page = setup();
    page.toggle.dispatchEvent(new Event('click'));
    page.panel.querySelector('.threedviewer-lighting-close').dispatchEvent(new Event('click'));
    assert.equal(page.panel.hidden, true);
    assert.equal(page.toggle.getAttribute('aria-expanded'), 'false');
    same(page.document.activeElement, page.toggle);
    assert.deepEqual(plain(page.panelEvents.at(-1)), { open: false });
});

for (const from of ['panel', 'toggle']) {
    test(`Escape on the ${from} closes the open panel and returns to the button`, () => {
        const page = setup();
        page.toggle.dispatchEvent(new Event('click'));
        const event = new Event('keydown', { key: 'Escape' });
        page[from].dispatchEvent(event);
        assert.equal(event.defaultPrevented, true);
        assert.equal(page.panel.hidden, true);
        assert.equal(page.toggle.getAttribute('aria-expanded'), 'false');
        same(page.document.activeElement, page.toggle);
        assert.deepEqual(plain(page.panelEvents.at(-1)), { open: false });
    });
}

test('Escape with the panel closed is left to the page', () => {
    const page = setup();
    const event = new Event('keydown', { key: 'Escape' });
    page.toggle.dispatchEvent(event);
    assert.equal(event.defaultPrevented, false);
    same(page.document.activeElement, null);
    assert.equal(page.panelEvents.length, 0);
});

test('Other keys do not close the panel', () => {
    const page = setup();
    page.toggle.dispatchEvent(new Event('click'));
    const event = new Event('keydown', { key: 'Enter' });
    page.panel.dispatchEvent(event);
    assert.equal(event.defaultPrevented, false);
    assert.equal(page.panel.hidden, false);
    same(page.document.activeElement, null);
});

test('A click outside the open panel closes it', () => {
    const page = setup();
    page.toggle.dispatchEvent(new Event('click'));
    pointer(page.document, 'pointerdown', page.viewer, 100, 100);
    pointer(page.document, 'pointerup', page.viewer, 102, 102);
    assert.equal(page.panel.hidden, true);
    assert.equal(page.toggle.getAttribute('aria-expanded'), 'false');
    assert.deepEqual(plain(page.panelEvents.at(-1)), { open: false });
    same(page.document.activeElement, null, 'focus stays where the click put it');
});

test('Pointer listeners are on the document, in the capture phase, so the viewer cannot swallow them', () => {
    const page = setup();
    for (const type of ['pointerdown', 'pointerup']) {
        const listener = page.document.listeners.find((l) => l.type === type);
        assert.ok(listener, type);
        assert.equal(listener.options, true);
    }
});

test('A drag outside the panel, to turn the model under the lights, leaves it open', () => {
    for (const [dx, dy] of [[6, 0], [0, 6], [-6, 0], [0, -6], [3, 3], [-3, -3], [40, -40]]) {
        const page = setup();
        page.toggle.dispatchEvent(new Event('click'));
        pointer(page.document, 'pointerdown', page.viewer, 100, 100);
        pointer(page.document, 'pointerup', page.viewer, 100 + dx, 100 + dy);
        assert.equal(page.panel.hidden, false, `moved ${dx}, ${dy}`);
    }
});

test('A click that moves under six pixels in all still counts as a click', () => {
    for (const [dx, dy] of [[5, 0], [0, -5], [-2, 3], [0, 0]]) {
        const page = setup();
        page.toggle.dispatchEvent(new Event('click'));
        pointer(page.document, 'pointerdown', page.viewer, 100, 100);
        pointer(page.document, 'pointerup', page.viewer, 100 + dx, 100 + dy);
        assert.equal(page.panel.hidden, true, `moved ${dx}, ${dy}`);
    }
});

test('A click inside the panel or on its button does not close it as outside', () => {
    const page = setup();
    page.toggle.dispatchEvent(new Event('click'));
    const slider = control(rows(page.panel)[1], 'azimuth');
    pointer(page.document, 'pointerdown', slider, 10, 10);
    pointer(page.document, 'pointerup', slider, 10, 10);
    assert.equal(page.panel.hidden, false);
    pointer(page.document, 'pointerdown', page.toggle, 10, 10);
    pointer(page.document, 'pointerup', page.toggle, 10, 10);
    assert.equal(page.panel.hidden, false, 'the button\'s own click toggles it instead');
    assert.equal(page.panelEvents.length, 1);
});

test('A press inside the panel released outside it does not close it', () => {
    const page = setup();
    page.toggle.dispatchEvent(new Event('click'));
    pointer(page.document, 'pointerdown', page.panel, 10, 10);
    pointer(page.document, 'pointerup', page.viewer, 10, 10);
    assert.equal(page.panel.hidden, false);
});

test('A click outside while the panel is closed does nothing', () => {
    const page = setup();
    pointer(page.document, 'pointerdown', page.viewer, 10, 10);
    page.toggle.dispatchEvent(new Event('click'));
    pointer(page.document, 'pointerup', page.viewer, 10, 10);
    assert.equal(page.panel.hidden, false, 'the press came before the panel opened');
    assert.deepEqual(plain(page.panelEvents), [{ open: true }]);
});

test('A release with no press outside before it does not close the panel', () => {
    const page = setup();
    page.toggle.dispatchEvent(new Event('click'));
    pointer(page.document, 'pointerdown', page.viewer, 10, 10);
    pointer(page.document, 'pointerup', page.viewer, 50, 50);
    pointer(page.document, 'pointerup', page.viewer, 10, 10);
    assert.equal(page.panel.hidden, false, 'the press is forgotten at its release');
});

// Lights turned round the view

test('Turned lights move their sliders, found by id, and later changes carry the turn', () => {
    const page = setup();
    page.viewer.dispatchEvent(new CustomEvent('threedviewer:lighting-turned', {
        detail: { lights: [
            { id: 'light-2', azimuth: 170, elevation: -45 },
            { id: 'unknown', azimuth: 1, elevation: 1 }
        ] }
    }));
    const [, first, second] = rows(page.panel);
    assert.equal(control(second, 'azimuth').value, '170');
    assert.equal(shown(second, 'azimuth'), '170°');
    assert.equal(control(second, 'elevation').value, '-45');
    assert.equal(shown(second, 'elevation'), '-45°');
    assert.equal(control(first, 'azimuth').value, '45', 'other lights stay');
    assert.equal(page.sent.length, 0, 'following the viewer sends nothing back');

    input(control(first, 'strength'), '2');
    const lights = page.sent[0].lights;
    assert.equal(lights[2].azimuth, 170);
    assert.equal(lights[2].elevation, -45);
    assert.equal(lights[1].azimuth, 45);
    assert.equal(lights.length, 3, 'an unknown light is not added');
});

test('A slider being dragged is not moved under the pointer, though the turn is kept', () => {
    const page = setup();
    const row = rows(page.panel)[1];
    control(row, 'azimuth').active = true;
    page.viewer.dispatchEvent(new CustomEvent('threedviewer:lighting-turned', {
        detail: { lights: [{ id: 'light-1', azimuth: 90, elevation: 60 }] }
    }));
    assert.equal(control(row, 'azimuth').value, '45');
    assert.equal(shown(row, 'azimuth'), '45°');
    assert.equal(control(row, 'elevation').value, '60', 'the slider not dragged follows');
    input(control(row, 'strength'), '2');
    assert.equal(page.sent[0].lights[1].elevation, 60);
});

test('Turned lights without a direction control are kept without failing', () => {
    const page = setup();
    page.viewer.dispatchEvent(new CustomEvent('threedviewer:lighting-turned', {
        detail: { lights: [{ id: 'ambient', azimuth: 10, elevation: 20 }] }
    }));
    assert.equal(rows(page.panel).length, 3);
});

test('Turned lights before the lights are reported are ignored', () => {
    const page = setup(null);
    assert.doesNotThrow(() => page.viewer.dispatchEvent(new CustomEvent('threedviewer:lighting-turned', {
        detail: { lights: [{ id: 'light-1', azimuth: 10, elevation: 20 }] }
    })));
    page.viewer.dispatchEvent(new CustomEvent('threedviewer:lighting-ready', { detail: rig() }));
    assert.equal(control(rows(page.panel)[1], 'azimuth').value, '45');
});

// Installing

test('Lights reported before the controls installed are read from the viewer element', () => {
    const document = makeDocument();
    const parts = makeStage(document, 'v');
    document.root.appendChild(parts.stage);
    parts.viewer.threedviewerLighting = rig();
    load(document);
    assert.equal(rows(parts.panel).length, 3);
    assert.equal(parts.toggle.hidden, false);
});

test('A loading page installs at DOMContentLoaded', () => {
    const document = makeDocument('loading');
    const parts = makeStage(document, 'v');
    document.root.appendChild(parts.stage);
    parts.viewer.threedviewerLighting = rig();
    load(document);
    assert.equal(parts.panel.dataset.lightingControlsReady, undefined);
    assert.equal(rows(parts.panel).length, 0);
    document.dispatchEvent(new Event('DOMContentLoaded'));
    assert.equal(parts.panel.dataset.lightingControlsReady, 'true');
    assert.equal(rows(parts.panel).length, 3);
});

test('A loaded page installs at once', () => {
    const document = makeDocument();
    load(document);
    assert.equal(document.listeners.filter((l) => l.type === 'DOMContentLoaded').length, 0);
});

test('Each panel drives the viewer beside it, even where another has the same id', () => {
    const document = makeDocument();
    const first = makeStage(document, 'same');
    const second = makeStage(document, 'same');
    document.root.appendChild(first.stage);
    document.root.appendChild(second.stage);
    load(document);
    second.viewer.dispatchEvent(new CustomEvent('threedviewer:lighting-ready', { detail: rig() }));
    assert.equal(rows(second.panel).length, 3);
    assert.equal(rows(first.panel).length, 0);
    assert.equal(first.toggle.hidden, true);
    assert.equal(second.toggle.hidden, false);
});

test('An id needing escape is still found beside the panel', () => {
    const document = makeDocument();
    const decoy = makeStage(document, 'model.1');
    const parts = makeStage(document, 'model.1');
    document.root.appendChild(decoy.stage);
    document.root.appendChild(parts.stage);
    load(document);
    parts.viewer.dispatchEvent(new CustomEvent('threedviewer:lighting-ready', { detail: rig() }));
    assert.equal(rows(parts.panel).length, 3);
});

test('A viewer elsewhere on the page is found by its id', () => {
    const document = makeDocument();
    const parts = makeStage(document, 'far', { noViewer: true });
    document.root.appendChild(parts.stage);
    document.root.appendChild(parts.viewer);
    load(document);
    parts.viewer.dispatchEvent(new CustomEvent('threedviewer:lighting-ready', { detail: rig() }));
    assert.equal(rows(parts.panel).length, 3);
});

test('Without CSS.escape the viewer is found by its id', () => {
    const document = makeDocument();
    const parts = makeStage(document, 'v');
    document.root.appendChild(parts.stage);
    load(document, false);
    parts.viewer.dispatchEvent(new CustomEvent('threedviewer:lighting-ready', { detail: rig() }));
    assert.equal(rows(parts.panel).length, 3);
});

for (const missing of ['noViewer', 'noToggle', 'noList', 'noTemplate']) {
    test(`A panel missing a part (${missing}) is left inert`, () => {
        const document = makeDocument();
        const parts = makeStage(document, 'v', { [missing]: true });
        document.root.appendChild(parts.stage);
        parts.viewer.threedviewerLighting = rig();
        assert.doesNotThrow(() => load(document));
        assert.equal(parts.panel.dataset.lightingControlsReady, 'true');
        assert.equal(parts.toggle.hidden, true);
        assert.equal(parts.toggle.listeners.length, 0);
        assert.equal(document.listeners.filter((l) => l.type.startsWith('pointer')).length, 0);
    });
}

test('A panel is installed once, however often the script runs', () => {
    const document = makeDocument();
    const parts = makeStage(document, 'v');
    document.root.appendChild(parts.stage);
    load(document);
    load(document);
    const sent = [];
    parts.viewer.addEventListener('threedviewer:lighting', (e) => sent.push(e.detail));
    parts.viewer.dispatchEvent(new CustomEvent('threedviewer:lighting-ready', { detail: rig() }));
    assert.equal(rows(parts.panel).length, 3);
    input(control(rows(parts.panel)[1], 'strength'), '2');
    assert.equal(sent.length, 1);
    parts.toggle.dispatchEvent(new Event('click'));
    assert.equal(parts.panel.hidden, false, 'one handler: a click opens, not opens and closes');
});

test('Every panel on the page is installed', () => {
    const document = makeDocument();
    const a = makeStage(document, 'a');
    const b = makeStage(document, 'b');
    document.root.appendChild(a.stage);
    document.root.appendChild(b.stage);
    a.viewer.threedviewerLighting = rig();
    b.viewer.threedviewerLighting = rig();
    load(document);
    assert.equal(rows(a.panel).length, 3);
    assert.equal(rows(b.panel).length, 3);
});

test('The first light reported follows its turn too', () => {
    const page = setup({ mode: 'viewer', lights: [
        { id: 'key', kind: 'key', color: '#ffffff', strength: 1, azimuth: 0, elevation: 0 }
    ] });
    page.viewer.dispatchEvent(new CustomEvent('threedviewer:lighting-turned', {
        detail: { lights: [{ id: 'key', azimuth: -30, elevation: 15 }] }
    }));
    const row = rows(page.panel)[0];
    assert.equal(control(row, 'azimuth').value, '-30');
    assert.equal(shown(row, 'elevation'), '15°');
});

test('A rebuilt list holds its rows and nothing else', () => {
    const page = setup();
    page.panel.querySelector('.threedviewer-lighting-reset').dispatchEvent(new Event('click'));
    const list = page.panel.querySelector('.threedviewer-lighting-lights');
    assert.equal(list.textContent, rows(page.panel).map((row) => row.textContent).join(''));
    assert.equal(list.children.length, 3);
});
