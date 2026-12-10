<?php

declare(strict_types=1);

namespace Viewer3DTest\Renderer;

use Omeka\Api\Representation\MediaRepresentation;
use PHPUnit\Framework\TestCase;
use ThreeDViewer\Media\FileRenderer\BabylonRenderer;
use ThreeDViewer\Settings\Lighting;
use Viewer3DTest\Doubles\DummyPhpRenderer;
use Viewer3DTest\Doubles\MutationBExposedRenderer;
use Viewer3DTest\Doubles\MutationBFailingSettingsRenderer;
use Viewer3DTest\Doubles\MutationBHostileTranslationRenderer;
use Viewer3DTest\Doubles\MutationBHtml;

/**
 * The markup and configuration Abstract3DRenderer shares with every viewer, read through
 * BabylonRenderer (the viewer that writes its lighting controls in a toolbar of their own) and
 * through a renderer that opens its helpers.
 */
class Abstract3DRendererMutationTest extends TestCase
{
    use MutationBHtml;

    private const CANVAS = 'babylon-canvas-42';
    private const PANEL = 'threedviewer-lighting-babylon-canvas-42';

    private const RIG = [
        'threedviewer_lights' => 'custom',
        'threedviewer_light_count' => 2,
        'threedviewer_light_ambient_color' => '#102030',
        'threedviewer_light_2_color' => '#ff0000',
    ];

    private function media(string $file = 'model.gltf', int $id = 42): MediaRepresentation
    {
        return new MediaRepresentation('https://example.org/files/original/' . $file, 'Sample', $file, $id);
    }

    private function babylon(DummyPhpRenderer $view, array $settings, ?MediaRepresentation $media = null): string
    {
        $view->setSettings($settings);
        return (new BabylonRenderer())->render($view, $media ?? $this->media(), []);
    }

    /**
     * Every element lighting-controls.js looks for, where it looks for it: the button that opens
     * the panel (aria-controls), the panel naming its viewer (data-threedviewer-target) and its
     * kinds of light (data-name-*), its title (aria-labelledby), reset and close, the mode switch,
     * the list it fills, and the template of a light's row with its data-property inputs.
     */
    public function testTheLightingControlsHaveTheStructureTheirScriptReads(): void
    {
        $html = $this->babylon(new DummyPhpRenderer(), ['threedviewer_lighting_controls' => true]);
        $this->assertClosesEveryElement($html);
        $xpath = $this->parse($html);

        $icon = 'svg aria-hidden="true" class="threedviewer-icon" fill="none" focusable="false" height="20"'
            . ' stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2"'
            . ' viewbox="0 0 24 24" width="20" > ';
        $range = function (string $property): string {
            [$min, $max] = Lighting::range($property);
            return 'max="' . $max . '" min="' . $min . '" step="' . Lighting::step($property) . '"';
        };
        $mode = 'threedviewer-lighting-mode-' . self::CANVAS;

        $toolbar = $this->one($xpath, '//div[@class="threedviewer-lighting-toolbar"]');
        $this->assertSame([
            'div class="threedviewer-lighting-toolbar"',
            '  button aria-controls="' . self::PANEL . '" aria-expanded="false" aria-label="Lighting"'
                . ' class="threedviewer-lighting-toggle" hidden="" title="Lighting" type="button"',
            '    ' . $icon . 'circle path',
        ], $this->outline($toolbar));

        $panel = $this->one($xpath, '//div[@class="threedviewer-lighting"]');
        $this->assertSame([
            'div aria-labelledby="' . self::PANEL . '-title" class="threedviewer-lighting"'
                . ' data-name-ambient="Ambient light" data-name-environment="Environment"'
                . ' data-name-key="Key light" data-name-light="Light %d" data-name-point="Point light"'
                . ' data-name-sky="Sky light" data-threedviewer-target="' . self::CANVAS . '" hidden=""'
                . ' id="' . self::PANEL . '" role="group"',
            '  div class="threedviewer-lighting-head"',
            '    span class="threedviewer-lighting-title" id="' . self::PANEL . '-title" | Lighting',
            '    button aria-label="Reset" class="threedviewer-lighting-reset" title="Reset" type="button"',
            '      ' . $icon . 'path path',
            '    button aria-label="Close" class="threedviewer-lighting-close" title="Close" type="button"',
            '      ' . $icon . 'path',
            '  fieldset class="threedviewer-lighting-mode"',
            '    legend | Lighting',
            '    label',
            '      input name="' . $mode . '" type="radio" value="model"',
            '      span | Fixed to the model',
            '    label',
            '      input name="' . $mode . '" type="radio" value="viewer"',
            '      span | Fixed to the viewer',
            '  div class="threedviewer-lighting-lights"',
            '  template',
            '    div class="threedviewer-lighting-light" role="group"',
            '      div class="threedviewer-lighting-row"',
            '        input aria-label="Colour" data-property="color" type="color"',
            '        span class="threedviewer-lighting-name"',
            '        input aria-label="Strength" data-property="strength" ' . $range('strength') . ' type="range"',
            '        output',
            '        button aria-expanded="false" aria-label="Direction and height"'
                . ' class="threedviewer-lighting-more" title="Direction and height" type="button"',
            '          ' . $icon . 'path',
            '      div class="threedviewer-lighting-details" hidden=""',
            '        label class="threedviewer-lighting-control"',
            '          span | Ground colour',
            '          input data-property="groundColor" type="color"',
            '        label class="threedviewer-lighting-control"',
            '          span | Direction',
            '          input data-property="azimuth" ' . $range('azimuth') . ' type="range"',
            '          output',
            '        label class="threedviewer-lighting-control"',
            '          span | Height',
            '          input data-property="elevation" ' . $range('elevation') . ' type="range"',
            '          output',
        ], $this->outline($panel));

        // The controls follow the viewer, inside its container, and nothing follows the panel
        $container = $this->one($xpath, '/html/body/div[@class="threedviewer-babylon-container"]');
        $this->assertCount(1, $this->topLevel($xpath));
        $this->assertSame($container, $toolbar->parentNode);
        $this->assertSame($container, $panel->parentNode);
        $this->assertSame('canvas', $this->previousElement($toolbar)->nodeName);
        $this->assertSame($toolbar, $this->previousElement($panel));
        $this->assertNull($this->nextElement($panel));
    }

    /**
     * A translation may hold quotes, ampersands and tags: in the lighting controls each one comes
     * back from the page exactly as translated, and never as markup.
     */
    public function testTranslatedLabelsOfTheLightingControlsAreEscaped(): void
    {
        $view = new MutationBHostileTranslationRenderer();
        $html = $this->babylon($view, ['threedviewer_lighting_controls' => true]);
        $xpath = $this->parse($html);
        $t = function (string $message) use ($view): string {
            return $view->translate($message);
        };

        // The info panel is left out: renderInfoPanel() writes its translations unescaped
        $this->assertSame(
            0,
            $xpath->query('//b[not(ancestor::div[@class="model-info"])]')->length,
            'No translation is read as markup'
        );

        $toggle = $this->one($xpath, '//button[@class="threedviewer-lighting-toggle"]');
        $this->assertSame($t('Lighting'), $toggle->getAttribute('aria-label'));
        $this->assertSame($t('Lighting'), $toggle->getAttribute('title'));

        $panel = $this->one($xpath, '//div[@class="threedviewer-lighting"]');
        $names = [
            'ambient' => 'Ambient light',
            'light' => 'Light %d',
            'key' => 'Key light',
            'sky' => 'Sky light',
            'point' => 'Point light',
            'environment' => 'Environment',
        ];
        foreach ($names as $kind => $name) {
            $this->assertSame($t($name), $panel->getAttribute('data-name-' . $kind), $kind);
        }
        $title = $this->one($xpath, '//span[@class="threedviewer-lighting-title"]');
        $this->assertSame($t('Lighting'), $title->textContent);
        $this->assertSame($t('Lighting'), $this->one($xpath, '//legend')->textContent);
        foreach (['reset' => 'Reset', 'close' => 'Close'] as $class => $label) {
            $button = $this->one($xpath, '//button[@class="threedviewer-lighting-' . $class . '"]');
            $this->assertSame($t($label), $button->getAttribute('aria-label'), $class);
            $this->assertSame($t($label), $button->getAttribute('title'), $class);
        }
        $this->assertSame(
            $t('Colour'),
            $this->one($xpath, '//input[@data-property="color"]')->getAttribute('aria-label')
        );
        $this->assertSame(
            $t('Strength'),
            $this->one($xpath, '//input[@data-property="strength"]')->getAttribute('aria-label')
        );
        $more = $this->one($xpath, '//button[@class="threedviewer-lighting-more"]');
        $this->assertSame($t('Direction and height'), $more->getAttribute('aria-label'));
        $this->assertSame($t('Direction and height'), $more->getAttribute('title'));
        $spans = [];
        foreach ($xpath->query('//fieldset//span | //label[@class="threedviewer-lighting-control"]/span') as $span) {
            $spans[] = $span->textContent;
        }
        $this->assertSame([
            $t('Fixed to the model'),
            $t('Fixed to the viewer'),
            $t('Ground colour'),
            $t('Direction'),
            $t('Height'),
        ], $spans);
        $this->assertSame(
            'Loading 3D model...' . MutationBHostileTranslationRenderer::TAIL,
            $this->one($xpath, '//div[@class="babylon-loading"]')->textContent
        );
    }

    /**
     * Brightness, the rig and the controls all reach the viewer element together.
     */
    public function testEveryLightingAttributeReachesTheViewerTogether(): void
    {
        $xpath = $this->parse($this->babylon(new DummyPhpRenderer(), self::RIG + [
            'threedviewer_light_brightness' => '1.5',
            'threedviewer_lighting_controls' => true,
        ]));

        $canvas = $this->one($xpath, '//canvas');
        $this->assertSame('1.5', $canvas->getAttribute('data-light-brightness'));
        $this->assertSame('true', $canvas->getAttribute('data-lighting-controls'));
        $rig = json_decode($canvas->getAttribute('data-lights'), true);
        $this->assertSame(Lighting::rig(Lighting::normalise(self::RIG)), $rig);
        $this->assertSame('#ff0000', $rig['lights'][1]['color']);
    }

    public function testBrightnessIsLeftOutWhereTheViewerTakesItAnotherWay(): void
    {
        $renderer = new MutationBExposedRenderer();
        $view = new DummyPhpRenderer();
        $view->setSettings(self::RIG + [
            'threedviewer_light_brightness' => 2,
            'threedviewer_lighting_controls' => true,
        ]);
        $config = $renderer->viewerConfig($view);

        $with = $renderer->lightingAttributes($view, $config);
        $without = $renderer->lightingAttributes($view, $config, false);
        $this->assertStringContainsString(' data-light-brightness="2"', $with);
        $this->assertStringNotContainsString('data-light-brightness', $without);
        $this->assertSame(str_replace(' data-light-brightness="2"', '', $with), $without);
        $this->assertStringContainsString(' data-lights="', $without);
        $this->assertStringContainsString(' data-lighting-controls="true"', $without);
    }

    /**
     * The rig is JSON in an attribute: escaped there, it comes back from the page as it was
     * written, quotes and all.
     */
    public function testTheRigIsEscapedForItsAttribute(): void
    {
        $renderer = new MutationBExposedRenderer();
        $view = new DummyPhpRenderer();
        $config = $renderer->viewerConfig($view);
        $config['rig'] = ['note' => '"><script>alert(1)</script>&'];

        $attributes = $renderer->lightingAttributes($view, $config);
        $this->assertStringNotContainsString('<script', $attributes);
        $xpath = $this->parse('<canvas' . $attributes . '></canvas>');
        $this->assertSame(0, $xpath->query('//script')->length);
        $this->assertSame(
            $config['rig'],
            json_decode($this->one($xpath, '//canvas')->getAttribute('data-lights'), true)
        );
    }

    /**
     * At most two decimals and no trailing zeros, whole numbers without a point.
     */
    public function testNumbersHaveAtMostTwoDecimalsAndNoTrailingZeros(): void
    {
        $renderer = new MutationBExposedRenderer();
        $this->assertSame('1.23', $renderer->number(1.234));
        $this->assertSame('1.24', $renderer->number(1.2351));
        $this->assertSame('0.05', $renderer->number(0.05));
        $this->assertSame('1.5', $renderer->number(1.50));
        $this->assertSame('2', $renderer->number(2.0));
        $this->assertSame('10', $renderer->number(10));
        $this->assertSame('0', $renderer->number(0));
    }

    public function testIdsStayUniquePerMediaOnEachPage(): void
    {
        $renderer = new MutationBExposedRenderer();
        $page = new DummyPhpRenderer();
        $one = $this->media('a.gltf', 5);
        $two = $this->media('b.gltf', 6);

        $this->assertSame('', $renderer->suffix($page, $one));
        $this->assertSame('', $renderer->suffix($page, $two), 'Another media starts again');
        $this->assertSame('-2', $renderer->suffix($page, $one));
        $this->assertSame('-3', $renderer->suffix($page, $one));
        $this->assertSame('-2', $renderer->suffix($page, $two));
        $this->assertSame('', (new MutationBExposedRenderer())->suffix(new DummyPhpRenderer(), $one), 'Another page');
        $this->assertSame('-4', (new MutationBExposedRenderer())->suffix($page, $one), 'Shared by every renderer');
    }

    public function testIconsAreDecorationDrawnInTheTextColour(): void
    {
        $renderer = new MutationBExposedRenderer();

        $xpath = $this->parse($renderer->svgIcon('sun'));
        $svg = $this->one($xpath, '/html/body/svg');
        $this->assertSame([
            'aria-hidden' => 'true',
            'class' => 'threedviewer-icon',
            'fill' => 'none',
            'focusable' => 'false',
            'height' => '20',
            'stroke' => 'currentColor',
            'stroke-linecap' => 'round',
            'stroke-linejoin' => 'round',
            'stroke-width' => '2',
            'viewbox' => '0 0 24 24',
            'width' => '20',
        ], $this->attributes($svg));
        $this->assertSame(['circle', 'path'], array_map(function (\DOMElement $shape): string {
            return $shape->nodeName;
        }, iterator_to_array($xpath->query('/html/body/svg/*'))));

        $svg = $this->one($this->parse($renderer->svgIcon('close', 'threedviewer-icon-exit')), '/html/body/svg');
        $this->assertSame('threedviewer-icon threedviewer-icon-exit', $svg->getAttribute('class'));
        $this->assertSame('true', $svg->getAttribute('aria-hidden'));
    }

    public function testTheInfoPanelNamesTheViewerAndShowsTheGridOnlyWhenAsked(): void
    {
        $renderer = new MutationBExposedRenderer();

        $view = new DummyPhpRenderer();
        $xpath = $this->parse($renderer->infoPanel($view, 'Babylon.js Viewer', false));
        $this->assertSame(
            ['div class="model-info" | Babylon.js Viewer - Use mouse to rotate, zoom and pan'],
            array_merge(...array_map([$this, 'outline'], $this->topLevel($xpath)))
        );
        $styles = implode("\n", $view->headStyle()->styles);
        $this->assertMatchesRegularExpression('/\.model-info, #info \{[^}]*position: absolute;/', $styles);
        $this->assertMatchesRegularExpression('/\.grid-overlay \{[^}]*background-image:/', $styles);

        $xpath = $this->parse($renderer->infoPanel(new DummyPhpRenderer(), 'Babylon.js Viewer', true));
        $this->assertSame([
            'div class="model-info" | Babylon.js Viewer - Use mouse to rotate, zoom and pan',
            'div class="grid-overlay"',
        ], array_merge(...array_map([$this, 'outline'], $this->topLevel($xpath))));
    }

    /**
     * Settings read as booleans are booleans in the configuration, whatever the stored value.
     */
    public function testBabylonSwitchesAreBooleans(): void
    {
        $renderer = new MutationBExposedRenderer();
        $view = new DummyPhpRenderer();

        $view->setSettings(['threedviewer_babylon_enable_xr' => '1', 'threedviewer_babylon_show_toolbar' => '1']);
        $config = $renderer->viewerConfig($view);
        $this->assertTrue($config['babylonEnableXR']);
        $this->assertTrue($config['babylonShowToolbar']);

        $view->setSettings(['threedviewer_babylon_enable_xr' => '0', 'threedviewer_babylon_show_toolbar' => '']);
        $config = $renderer->viewerConfig($view);
        $this->assertFalse($config['babylonEnableXR']);
        $this->assertFalse($config['babylonShowToolbar']);
    }

    /**
     * Where the settings cannot be read, the viewer keeps the defaults and the reason is logged.
     */
    public function testUnreadableSettingsFallBackToTheDefaultsAndAreLogged(): void
    {
        $log = tempnam(sys_get_temp_dir(), 'threedviewer-log');
        $previous = ini_set('error_log', $log);
        try {
            $config = (new MutationBExposedRenderer())->viewerConfig(new MutationBFailingSettingsRenderer());
        } finally {
            ini_set('error_log', (string) $previous);
        }
        $logged = (string) file_get_contents($log);
        unlink($log);

        $this->assertStringContainsString('Error getting settings: Settings are unavailable', $logged);
        $defaults = Lighting::defaults();
        $this->assertSame($defaults['threedviewer_viewer_height'], $config['height']);
        $this->assertSame($defaults['threedviewer_default_library'], $config['defaultLibrary']);
        $this->assertSame(Lighting::normalise([]), $config['lighting']);
        $this->assertNull($config['rig']);
        $this->assertFalse($config['lightingControls']);
    }

    /**
     * A renderer reads the current site's settings, and nothing where there is no site.
     */
    public function testSiteSettingsAreReadOnlyOnASite(): void
    {
        $renderer = new MutationBExposedRenderer();
        $view = new DummyPhpRenderer();

        $this->assertNull($renderer->readerOfSiteSettings($view), 'No site, as on admin pages');

        $view->setSiteSettings(['threedviewer_light_brightness' => '0.5']);
        $reader = $renderer->readerOfSiteSettings($view);
        $this->assertIsCallable($reader);
        $this->assertSame('0.5', $reader('threedviewer_light_brightness'));
    }

    private function previousElement(\DOMNode $node): ?\DOMElement
    {
        for ($node = $node->previousSibling; $node !== null; $node = $node->previousSibling) {
            if ($node instanceof \DOMElement) {
                return $node;
            }
        }
        return null;
    }

    private function nextElement(\DOMNode $node): ?\DOMElement
    {
        for ($node = $node->nextSibling; $node !== null; $node = $node->nextSibling) {
            if ($node instanceof \DOMElement) {
                return $node;
            }
        }
        return null;
    }
}
