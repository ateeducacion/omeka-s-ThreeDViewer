<?php

declare(strict_types=1);

namespace Viewer3DTest\Renderer;

use Omeka\Api\Representation\MediaRepresentation;
use PHPUnit\Framework\TestCase;
use ThreeDViewer\Media\FileRenderer\GlbRenderer;
use Viewer3DTest\Doubles\MutationPhpRenderer;

/**
 * The markup GlbRenderer writes for model-viewer and for viewer-controls.js, which finds the
 * stage by .threedviewer-model-stage and its fullscreen button inside .threedviewer-fullscreen,
 * reading the button's data-enter-label and data-exit-label.
 */
class GlbRendererMutationTest extends TestCase
{
    private const MODEL_VIEWER_STYLE = 'style="width: 100%; height: 100%; background-color: #b5b5b5;">';

    private function render(array $settings, ?MediaRepresentation $media = null): array
    {
        $view = new MutationPhpRenderer();
        $view->setSettings($settings);
        $media = $media
            ?: new MediaRepresentation('https://example.org/files/original/model.glb', 'Sample', 'model.glb');
        return [(new GlbRenderer())->render($view, $media, []), $view];
    }

    private function icon(string $class, string $paths): string
    {
        return '<svg class="threedviewer-icon' . ($class === '' ? '' : ' ' . $class) . '" aria-hidden="true"'
            . ' focusable="false" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor"'
            . ' stroke-width="2" stroke-linecap="round" stroke-linejoin="round">' . $paths . '</svg>';
    }

    /**
     * With untouched settings a viewer gets exactly the markup it always had: the stage at the
     * configured height, model-viewer, the fullscreen button with both icons and the help.
     */
    public function testDefaultSettingsGiveTheStageModelViewerAndItsControls(): void
    {
        [$html] = $this->render([]);

        $expected = '<div class="threedviewer-model-stage" style="position: relative; width: 100%; height: 500px;">'
            . '<model-viewer src="//example.org/files/original/model.glb" alt="Sample" camera-controls '
            . 'data-lighting-mode="model" auto-rotate ' . self::MODEL_VIEWER_STYLE . '</model-viewer>'
            . '<div class="threedviewer-control threedviewer-fullscreen">'
            . '<button type="button" aria-label="View 3D model fullscreen" title="View 3D model fullscreen" '
            . 'data-enter-label="View 3D model fullscreen" data-exit-label="Exit fullscreen 3D model">'
            . $this->icon('threedviewer-icon-enter', '<path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/>')
            . $this->icon('threedviewer-icon-exit', '<path d="M9 4v5H4M15 4v5h5M9 20v-5H4M15 20v-5h5"/>')
            . '</button></div>'
            . '<details class="threedviewer-control threedviewer-help">'
            . '<summary aria-label="3D viewer controls" title="3D viewer controls">'
            . $this->icon('', '<circle cx="12" cy="12" r="9"/>'
                . '<path d="M9.6 9.4a2.5 2.5 0 1 1 3.4 2.4c-.6.3-1 .8-1 1.5v.4M12 17.1v.1"/>')
            . '</summary><p>Use mouse to rotate, zoom and pan</p></details>'
            . '</div>';
        $this->assertSame($expected, $html);
    }

    public function testModelViewerIsLoadedAsAModuleBeforeTheControls(): void
    {
        [, $view] = $this->render([]);

        $this->assertSame(
            [
                ['/modules/ThreeDViewer/vendor/model-viewer/model-viewer.min.js', 'module'],
                ['/modules/ThreeDViewer/js/viewer-controls.js', null],
            ],
            $view->headScript()->typed,
            'model-viewer is an ES module; nothing else is needed with default lighting'
        );
        $this->assertSame(['/modules/ThreeDViewer/css/model-viewer-controls.css'], $view->headLink()->files);
    }

    public function testAutoRotateFollowsTheSetting(): void
    {
        [$on] = $this->render(['threedviewer_auto_rotate' => true]);
        [$off] = $this->render(['threedviewer_auto_rotate' => false]);

        $this->assertStringContainsString('data-lighting-mode="model" auto-rotate style=', $on);
        $this->assertStringContainsString('data-lighting-mode="model" style=', $off);
        $this->assertStringNotContainsString('auto-rotate', $off);
    }

    public function testTheGridOverlayIsTheStagesFirstChild(): void
    {
        [$html] = $this->render(['threedviewer_show_grid' => true]);

        $this->assertStringStartsWith(
            '<div class="threedviewer-model-stage" style="position: relative; width: 100%; height: 500px;">'
            . '<div class="grid-overlay"></div><model-viewer src=',
            $html
        );
    }

    /**
     * The height is a number of pixels: whatever the setting holds cannot leave the style attribute.
     */
    public function testHeightIsWholePixels(): void
    {
        [$html] = $this->render(['threedviewer_viewer_height' => '320"><script>x</script>']);

        $this->assertStringStartsWith(
            '<div class="threedviewer-model-stage" style="position: relative; width: 100%; height: 320px;">',
            $html
        );
        $this->assertStringNotContainsString('<script>', $html);
    }

    public function testHostileTitleUrlAndColourAreEscaped(): void
    {
        $media = new MediaRepresentation(
            'http://example.org/files/original/a"b<c>&d.glb',
            'Title "quoted" <b>bold</b> & more',
            'a.glb'
        );
        [$html] = $this->render(['threedviewer_background_color' => 'red;" onload="alert(1)'], $media);

        $this->assertStringContainsString(
            '<model-viewer src="//example.org/files/original/a&quot;b&lt;c&gt;&amp;d.glb" '
            . 'alt="Title &quot;quoted&quot; &lt;b&gt;bold&lt;/b&gt; &amp; more"',
            $html
        );
        $this->assertStringContainsString(
            'style="width: 100%; height: 100%; background-color: red;&quot; onload=&quot;alert(1);">',
            $html
        );
        $this->assertStringNotContainsString('<b>', $html);
        $this->assertStringNotContainsString('" onload=', $html);
    }

    /**
     * The lighting controls find model-viewer by its id, which is unique on the page even for a
     * media shown twice.
     */
    public function testTheViewerIdIsTheMediaIdThenACountForRepeats(): void
    {
        $view = new MutationPhpRenderer();
        $view->setSettings(['threedviewer_lighting_controls' => true]);
        $media = new MediaRepresentation('https://example.org/files/original/model.glb', 'Sample', 'model.glb', 7);
        $renderer = new GlbRenderer();

        $first = $renderer->render($view, $media, []);
        $second = $renderer->render($view, $media, []);

        $this->assertStringContainsString('<model-viewer id="threedviewer-model-7" src=', $first);
        $this->assertStringContainsString('data-threedviewer-target="threedviewer-model-7"', $first);
        $this->assertStringContainsString('<model-viewer id="threedviewer-model-7-2" src=', $second);
        $this->assertStringContainsString('data-threedviewer-target="threedviewer-model-7-2"', $second);
    }

    /**
     * The lighting panel sits in the stage right after the toolbar holding the button that opens it:
     * outside .threedviewer-control, whose toolbar button styles must not reach the panel's own
     * buttons, and before the help, so keyboard focus moves from the button into the panel.
     */
    public function testTheLightingPanelFollowsTheToolbarInsideTheStage(): void
    {
        [$html] = $this->render(['threedviewer_lighting_controls' => true]);

        $this->assertMatchesRegularExpression(
            '/<button type="button" class="threedviewer-lighting-toggle"[^>]*>.*?<\/button><\/div>'
            . '<div class="threedviewer-lighting" id="threedviewer-lighting-threedviewer-model-1" hidden/s',
            $html
        );
        $this->assertMatchesRegularExpression(
            '/<\/template><\/div><details class="threedviewer-control threedviewer-help">.*<\/details><\/div>$/s',
            $html
        );
    }

    /**
     * model-viewer's own lighting attributes come after the lighting mode, separated by single
     * spaces, followed by the viewer's data attributes and auto-rotate.
     */
    public function testLightingAttributesAreSeparatedBySingleSpaces(): void
    {
        [$html] = $this->render([
            'threedviewer_light_brightness' => '1.5',
            'threedviewer_model_viewer_environment' => 'neutral',
            'threedviewer_model_viewer_shadow_intensity' => '0.4',
            'threedviewer_model_viewer_shadow_softness' => '0.25',
            'threedviewer_lighting_controls' => true,
        ]);

        $this->assertStringContainsString(
            '<model-viewer id="threedviewer-model-1" src="//example.org/files/original/model.glb" alt="Sample" '
            . 'camera-controls data-lighting-mode="model" exposure="1.5" environment-image="neutral" '
            . 'shadow-intensity="0.4" shadow-softness="0.25" data-lighting-controls="true" auto-rotate '
            . self::MODEL_VIEWER_STYLE . '</model-viewer>',
            $html
        );
    }

    public function testOneLightingAttributeIsFollowedByASingleSpace(): void
    {
        [$html] = $this->render(['threedviewer_light_brightness' => '2', 'threedviewer_auto_rotate' => false]);

        $this->assertStringContainsString(
            'camera-controls data-lighting-mode="model" exposure="2" ' . self::MODEL_VIEWER_STYLE,
            $html
        );
    }

    public function testTheRigFollowsTheOtherAttributesAfterASingleSpace(): void
    {
        [$html, $view] = $this->render([
            'threedviewer_lights' => 'custom',
            'threedviewer_light_count' => 1,
            'threedviewer_model_viewer_shadow_intensity' => '0.5',
            'threedviewer_auto_rotate' => false,
        ]);

        $this->assertMatchesRegularExpression(
            '/camera-controls data-lighting-mode="model" shadow-intensity="0\.5" data-lights="[^"]+" '
            . preg_quote(self::MODEL_VIEWER_STYLE, '/') . '/',
            $html
        );

        [$html] = $this->render(['threedviewer_lights' => 'custom', 'threedviewer_light_count' => 1]);
        $this->assertMatchesRegularExpression(
            '/camera-controls data-lighting-mode="model" data-lights="[^"]+" auto-rotate style=/',
            $html
        );
        $this->assertContains('/modules/ThreeDViewer/js/model-viewer-lighting.js', $view->headScript()->files);
    }
}
