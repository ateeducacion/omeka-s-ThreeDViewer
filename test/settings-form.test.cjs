// Run with: node --test test/settings-form.test.cjs
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { test } = require('node:test');
const { runInNewContext } = require('node:vm');

const source = readFileSync(join(__dirname, '../asset/js/settings-form.js'), 'utf8');

/**
 * A form of fields as Omeka renders them: each element alone in a .field. Only what
 * settings-form.js uses: querySelector(All) by name and by data-show-if, closest('.field'),
 * and the form's change listener.
 */
const conditional = (e) => (e.dataset.showIf && e.dataset.showIf.startsWith('threedviewer_'))
    || (e.dataset.showIfLibrary && e.name.startsWith('threedviewer_'));

function makeForm(elements) {
    const listeners = {};
    const list = elements.map(function (spec) {
        const field = { style: { display: '' }, parentNode: spec.group || null, classList: { contains: (c) => c === 'field' } };
        if (spec.group) {
            spec.group.children.push(field);
        }
        return Object.assign({
            tag: spec.tag || 'select',
            type: spec.type || '',
            dataset: spec.dataset || {},
            closest: (selector) => (selector === '.field' ? field : null),
            field
        }, spec);
    });
    const form = {
        dataset: {},
        elements: list,
        addEventListener: (type, listener) => { listeners[type] = listener; },
        change: () => listeners.change(),
        querySelector(selector) {
            if (selector.startsWith('[data-show-if')) {
                return list.find(conditional) || null;
            }
            const name = /name="([^"]+)"/.exec(selector)[1];
            return list.find((e) => e.name === name && e.type !== 'hidden') || null;
        },
        querySelectorAll(selector) {
            return list.filter(conditional);
        }
    };
    return form;
}

function install(form) {
    const window = {};
    runInNewContext(source, { window });
    window.ThreeDViewerSettingsForm.install({ querySelectorAll: () => [form] });
}

const shown = (form, name) => form.elements.find((e) => e.name === name).field.style.display !== 'none';

function rigForm(lights, count, environment) {
    return makeForm([
        { name: 'threedviewer_lights', value: lights },
        { name: 'threedviewer_light_count', value: count,
            dataset: { showIf: 'threedviewer_lights', showIfValue: '["custom"]' } },
        { name: 'threedviewer_light_1_color', type: 'color', value: '#ffffff',
            dataset: { showIf: 'threedviewer_light_count', showIfMin: '1' } },
        { name: 'threedviewer_light_3_color', type: 'color', value: '#ffffff',
            dataset: { showIf: 'threedviewer_light_count', showIfMin: '3' } },
        { name: 'threedviewer_model_viewer_environment', value: environment,
            dataset: { showIf: 'threedviewer_lights', showIfValue: '["","default"]' } },
        { name: 'threedviewer_model_viewer_environment_url', type: 'text', value: '',
            dataset: { showIf: 'threedviewer_model_viewer_environment', showIfValue: '["custom"]' } }
    ]);
}

test('Viewer default: the rig is hidden, its lights with it', () => {
    const form = rigForm('default', '4', 'custom');
    install(form);
    assert.equal(shown(form, 'threedviewer_light_count'), false);
    assert.equal(shown(form, 'threedviewer_light_1_color'), false, 'chained: hidden with the count');
    assert.equal(shown(form, 'threedviewer_model_viewer_environment'), true);
    assert.equal(shown(form, 'threedviewer_model_viewer_environment_url'), true);
});

test('Custom: lights up to the count, and the environment settings hidden', () => {
    const form = rigForm('custom', '2', 'custom');
    install(form);
    assert.equal(shown(form, 'threedviewer_light_count'), true);
    assert.equal(shown(form, 'threedviewer_light_1_color'), true);
    assert.equal(shown(form, 'threedviewer_light_3_color'), false);
    assert.equal(shown(form, 'threedviewer_model_viewer_environment'), false);
    assert.equal(shown(form, 'threedviewer_model_viewer_environment_url'), false, 'chained');
});

test('A site keeping the module lights sees the environment settings; changes apply as made', () => {
    const form = rigForm('', '1', 'neutral');
    install(form);
    assert.equal(shown(form, 'threedviewer_model_viewer_environment'), true);
    assert.equal(shown(form, 'threedviewer_model_viewer_environment_url'), false);
    assert.equal(shown(form, 'threedviewer_light_1_color'), false);

    form.elements[0].value = 'custom';
    form.elements[1].value = '3';
    form.change();
    assert.equal(shown(form, 'threedviewer_light_3_color'), true);
    assert.equal(shown(form, 'threedviewer_model_viewer_environment'), false);
});

function libraryForm(library, lights) {
    return makeForm([
        { name: 'threedviewer_default_library', value: library },
        { name: 'threedviewer_lights', value: lights },
        { name: 'threedviewer_model_viewer_shadow_intensity', type: 'number', value: '0',
            dataset: { showIfLibrary: '["model-viewer"]' } },
        { name: 'threedviewer_model_viewer_environment', value: 'custom',
            dataset: { showIf: 'threedviewer_lights', showIfValue: '["","default"]', showIfLibrary: '["model-viewer"]' } },
        { name: 'threedviewer_model_viewer_environment_url', type: 'text', value: '',
            dataset: { showIf: 'threedviewer_model_viewer_environment', showIfValue: '["custom"]',
                showIfLibrary: '["model-viewer"]' } },
        { name: 'threedviewer_babylon_camera', value: 'arcRotate', dataset: { showIfLibrary: '["babylon"]' } },
        { name: 'threedviewer_babylon_lighting', value: 'hemispheric',
            dataset: { showIf: 'threedviewer_lights', showIfValue: '["","default"]', showIfLibrary: '["babylon"]' } }
    ]);
}

test('Babylon.js: the model-viewer settings are hidden, the Babylon.js ones shown', () => {
    const form = libraryForm('babylon', 'default');
    install(form);
    assert.equal(shown(form, 'threedviewer_model_viewer_shadow_intensity'), false);
    assert.equal(shown(form, 'threedviewer_model_viewer_environment'), false);
    assert.equal(shown(form, 'threedviewer_model_viewer_environment_url'), false);
    assert.equal(shown(form, 'threedviewer_babylon_camera'), true);
    assert.equal(shown(form, 'threedviewer_babylon_lighting'), true);
});

test('model-viewer: the other way round; both conditions apply', () => {
    const form = libraryForm('model-viewer', 'custom');
    install(form);
    assert.equal(shown(form, 'threedviewer_model_viewer_shadow_intensity'), true);
    assert.equal(shown(form, 'threedviewer_model_viewer_environment'), false, 'Custom lights');
    assert.equal(shown(form, 'threedviewer_babylon_camera'), false);
    assert.equal(shown(form, 'threedviewer_babylon_lighting'), false);

    form.elements[1].value = 'default';
    form.elements[0].value = 'babylon';
    form.change();
    assert.equal(shown(form, 'threedviewer_babylon_lighting'), true, 'changes apply as made');
    assert.equal(shown(form, 'threedviewer_model_viewer_shadow_intensity'), false);
});

test('A site, with no library select, follows the module library given on each element', () => {
    const form = makeForm([
        { name: 'threedviewer_model_viewer_shadow_intensity', type: 'number', value: '',
            dataset: { showIfLibrary: '["model-viewer"]', library: 'babylon' } },
        { name: 'threedviewer_babylon_environment', value: '',
            dataset: { showIfLibrary: '["babylon"]', library: 'babylon' } },
        { name: 'threedviewer_babylon_lighting', value: '',
            dataset: { showIfLibrary: '["babylon"]' } }
    ]);
    install(form);
    assert.equal(shown(form, 'threedviewer_model_viewer_shadow_intensity'), false);
    assert.equal(shown(form, 'threedviewer_babylon_environment'), true);
    assert.equal(shown(form, 'threedviewer_babylon_lighting'), true, 'no library known: shown');
});

const group = () => ({ tagName: 'FIELDSET', children: [{ classList: { contains: () => false }, style: {} }], style: { display: '' } });

test('A group is hidden while all its fields are, and shown again with one', () => {
    const rig = group();
    const light3 = group();
    const form = makeForm([
        { name: 'threedviewer_lights', value: 'default' },
        { name: 'threedviewer_light_count', value: '2', group: rig,
            dataset: { showIf: 'threedviewer_lights', showIfValue: '["custom"]' } },
        { name: 'threedviewer_light_3_color', type: 'color', value: '#ffffff', group: light3,
            dataset: { showIf: 'threedviewer_light_count', showIfMin: '3' } },
        { name: 'threedviewer_light_3_strength', type: 'number', value: '1', group: light3,
            dataset: { showIf: 'threedviewer_light_count', showIfMin: '3' } }
    ]);
    install(form);
    assert.equal(rig.style.display, 'none');
    assert.equal(light3.style.display, 'none');

    form.elements[0].value = 'custom';
    form.change();
    assert.equal(rig.style.display, '');
    assert.equal(light3.style.display, 'none', 'two lights');

    form.elements[1].value = '3';
    form.change();
    assert.equal(light3.style.display, '');
});

/**
 * A form whose querySelector() matches a selector list strictly, as a browser does: each part must
 * be `tag[name="…"]`, optionally `:not([type="hidden"])`, or the conditional elements' selector.
 */
function strictForm(elements) {
    const form = makeForm(elements);
    form.querySelector = function (selector) {
        if (selector.startsWith('[data-show-if')) {
            return form.elements.find(conditional) || null;
        }
        const parts = selector.split(', ').map(function (part) {
            const match = /^(select|input)\[name="([^"]+)"\](:not\(\[type="hidden"\]\))?$/.exec(part);
            assert.ok(match, `a valid selector: ${part}`);
            return { tag: match[1], name: match[2], visible: Boolean(match[3]) };
        });
        return form.elements.find((e) => parts.some((p) => e.tag === p.tag && e.name === p.name
            && !(p.visible && e.type === 'hidden'))) || null;
    };
    return form;
}

test('The element a condition names is its select or visible input, never a hidden input of that name', () => {
    const form = strictForm([
        // As Omeka renders a checkbox: a hidden input first, of the same name
        { name: 'threedviewer_lights', tag: 'input', type: 'hidden', value: 'custom' },
        { name: 'threedviewer_lights', tag: 'select', value: 'default' },
        { name: 'threedviewer_count', tag: 'input', type: 'hidden', value: '4' },
        { name: 'threedviewer_count', tag: 'input', type: 'number', value: '1' },
        { name: 'threedviewer_light_count', tag: 'select', value: '2',
            dataset: { showIf: 'threedviewer_lights', showIfValue: '["custom"]' } },
        { name: 'threedviewer_light_3_color', tag: 'input', type: 'color', value: '#ffffff',
            dataset: { showIf: 'threedviewer_count', showIfMin: '3' } }
    ]);
    install(form);
    assert.equal(form.elements[4].field.style.display, 'none', 'by the select, not the hidden input');
    assert.equal(form.elements[5].field.style.display, 'none', 'by the number input, not the hidden one');

    form.elements[1].value = 'custom';
    form.elements[3].value = '3';
    form.change();
    assert.equal(form.elements[4].field.style.display, '');
    assert.equal(form.elements[5].field.style.display, '');
});

test('The library select is found by name among the form\'s elements', () => {
    const form = strictForm([
        { name: 'threedviewer_default_library', tag: 'select', value: 'babylon' },
        { name: 'threedviewer_model_viewer_shadow_intensity', tag: 'input', type: 'number', value: '0',
            dataset: { showIfLibrary: '["model-viewer"]', library: 'model-viewer' } }
    ]);
    install(form);
    assert.equal(form.elements[1].field.style.display, 'none', 'the select wins over data-library');
});

test('A field shown has its display cleared, not set to another value', () => {
    const form = rigForm('custom', '1', 'custom');
    form.elements.forEach((e) => { e.field.style.display = 'none'; });
    install(form);
    assert.equal(form.elements[1].field.style.display, '');
    assert.equal(form.elements[2].field.style.display, '');
    assert.equal(form.elements[3].field.style.display, 'none');
});

test('An element outside any .field is left alone, and the others still apply', () => {
    const form = rigForm('default', '4', 'custom');
    form.elements[1].closest = () => null;
    assert.doesNotThrow(() => install(form));
    assert.equal(shown(form, 'threedviewer_light_1_color'), false);
    assert.equal(shown(form, 'threedviewer_model_viewer_environment'), true);
});

test('Only fieldsets are hidden as groups, never another parent of the fields', () => {
    const div = { tagName: 'DIV', children: [], style: { display: '' } };
    const form = makeForm([
        { name: 'threedviewer_lights', value: 'default' },
        { name: 'threedviewer_light_count', value: '2', group: div,
            dataset: { showIf: 'threedviewer_lights', showIfValue: '["custom"]' } }
    ]);
    install(form);
    assert.equal(shown(form, 'threedviewer_light_count'), false);
    assert.equal(div.style.display, '', 'not a group');
});

/** A document of forms, which answers only querySelectorAll('form') */
function documentOf(...forms) {
    return { querySelectorAll: (selector) => (selector === 'form' ? forms : []) };
}

function load(context) {
    runInNewContext(source, context);
    return context.window ? context.window : context;
}

test('install() takes each form of the document, once, and only forms with conditional fields', () => {
    const form = rigForm('default', '4', 'custom');
    let listeners = 0;
    const add = form.addEventListener;
    form.addEventListener = (type, listener) => { listeners++; add(type, listener); };
    const plain = makeForm([{ name: 'other', value: '' }]);
    let plainListeners = 0;
    plain.addEventListener = () => { plainListeners++; };

    const settingsForm = load({ window: {} }).ThreeDViewerSettingsForm;
    settingsForm.install(documentOf(plain, form));
    assert.equal(listeners, 1);
    assert.equal(form.dataset.threedviewerShowIf, 'true');
    assert.equal(shown(form, 'threedviewer_light_count'), false, 'applied straight away');
    assert.equal(plainListeners, 0, 'a form without conditional fields is left alone');
    assert.equal(plain.dataset.threedviewerShowIf, undefined);

    settingsForm.install(documentOf(plain, form));
    assert.equal(listeners, 1, 'a form is set up only once');
});

test('Loaded into a page, it sets up the forms once the document is ready', () => {
    for (const readyState of ['loading', 'interactive', 'complete']) {
        const form = rigForm('default', '4', 'custom');
        const documentListeners = {};
        const document = Object.assign(documentOf(form), {
            readyState,
            addEventListener: (type, listener) => { documentListeners[type] = listener; }
        });
        const window = load({ window: { document } });
        assert.equal(typeof window.ThreeDViewerSettingsForm.install, 'function');
        if (readyState === 'loading') {
            assert.equal(form.dataset.threedviewerShowIf, undefined, `${readyState}: not yet`);
            assert.deepEqual(Object.keys(documentListeners), ['DOMContentLoaded']);
            documentListeners.DOMContentLoaded();
        } else {
            assert.deepEqual(Object.keys(documentListeners), [], `${readyState}: no need to wait`);
        }
        assert.equal(form.dataset.threedviewerShowIf, 'true', `${readyState}: set up`);
        assert.equal(shown(form, 'threedviewer_light_count'), false, `${readyState}: applied`);
    }
});

test('Without a window, as in a test, it exports itself on the global object', () => {
    const context = load({});
    assert.equal(typeof context.ThreeDViewerSettingsForm.applies, 'function');
});
