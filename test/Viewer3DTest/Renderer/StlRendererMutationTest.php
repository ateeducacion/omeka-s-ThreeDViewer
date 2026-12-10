<?php

declare(strict_types=1);

namespace Viewer3DTest\Renderer;

use Omeka\Api\Representation\MediaRepresentation;
use PHPUnit\Framework\TestCase;
use ThreeDViewer\Media\FileRenderer\StlRenderer;
use Viewer3DTest\Doubles\MutationPhpRenderer;

/**
 * The markup StlRenderer writes for stl-viewer.js, which starts a viewer for each element with
 * data-stl-url, reads its settings from its data attributes (auto-rotate and grid as the strings
 * "true"/"false") and draws into the element's parent container.
 */
class StlRendererMutationTest extends TestCase
{
    private function render(array $settings, ?MediaRepresentation $media = null): array
    {
        $view = new MutationPhpRenderer();
        $view->setSettings($settings);
        $media = $media ?: new MediaRepresentation('https://example.org/files/original/mesh.stl', 'Sample', 'mesh.stl');
        return [(new StlRenderer())->render($view, $media, []), $view];
    }

    /**
     * With untouched settings a viewer gets exactly the markup it always had.
     */
    public function testDefaultSettingsGiveTheContainerWithTheViewerSettings(): void
    {
        [$html] = $this->render([]);

        $this->assertSame(
            '<div class="threedviewer-stl-container">'
            . '<div class="model-info">STL Viewer - Use mouse to rotate, zoom and pan</div>'
            . '<div class="threedviewer-stl-loading" id="threedviewer-stl-1"'
            . ' data-stl-url="//example.org/files/original/mesh.stl" data-foreground-color="#0000FF"'
            . ' data-background-color="#b5b5b5" data-auto-rotate="true" data-show-grid="false"'
            . ' data-lighting-mode="model">Loading STL model...</div>'
            . '</div>',
            $html
        );
    }

    /**
     * Three.js first, then its loader and controls that extend it, then the viewer that uses them.
     */
    public function testScriptsLoadInDependencyOrder(): void
    {
        [, $view] = $this->render([]);

        $this->assertSame(
            [
                '/modules/ThreeDViewer/vendor/three/three.min.js',
                '/modules/ThreeDViewer/vendor/three/STLLoader.js',
                '/modules/ThreeDViewer/vendor/three/OrbitControls.js',
                '/modules/ThreeDViewer/js/stl-viewer.js',
            ],
            $view->headScript()->files
        );
    }

    public function testTheLightingScriptLoadsBeforeTheViewer(): void
    {
        [, $view] = $this->render(['threedviewer_light_brightness' => 2]);

        $this->assertSame(
            [
                '/modules/ThreeDViewer/vendor/three/three.min.js',
                '/modules/ThreeDViewer/vendor/three/STLLoader.js',
                '/modules/ThreeDViewer/vendor/three/OrbitControls.js',
                '/modules/ThreeDViewer/js/lighting-rig.js',
                '/modules/ThreeDViewer/js/stl-viewer.js',
            ],
            $view->headScript()->files
        );
    }

    /**
     * The container takes the configured height in whole pixels, so the setting cannot break out
     * of the stylesheet.
     */
    public function testTheContainerStyleHasTheHeightInWholePixels(): void
    {
        [, $view] = $this->render(['threedviewer_viewer_height' => '320px; } body { display: none']);

        $style = $view->headStyle()->styles[0];
        $this->assertStringStartsWith("\n            .threedviewer-stl-container {\n", $style);
        $this->assertStringContainsString(
            ".threedviewer-stl-container {\n                position: relative;\n"
            . "                height: 320px;\n                width: 100%;",
            $style
        );
        $this->assertStringContainsString('.threedviewer-stl-loading {', $style);
        $this->assertStringContainsString('.hidden { display: none !important; }', $style);
        $this->assertStringNotContainsString('body', $style);
    }

    /**
     * @dataProvider flags
     */
    public function testAutoRotateAndGridAreTheStringsTheViewerCompares(bool $autoRotate, bool $grid): void
    {
        [$html] = $this->render(['threedviewer_auto_rotate' => $autoRotate, 'threedviewer_show_grid' => $grid]);

        $this->assertStringContainsString(
            ' data-auto-rotate="' . ($autoRotate ? 'true' : 'false') . '"'
            . ' data-show-grid="' . ($grid ? 'true' : 'false') . '"',
            $html
        );
        if ($grid) {
            $this->assertStringContainsString('<div class="grid-overlay"></div>', $html);
        } else {
            $this->assertStringNotContainsString('grid-overlay', $html);
        }
    }

    public function flags(): array
    {
        return [
            'both on' => [true, true],
            'both off' => [false, false],
            'rotate only' => [true, false],
            'grid only' => [false, true],
        ];
    }

    public function testHostileSettingsAndUrlAreEscaped(): void
    {
        $media = new MediaRepresentation('http://example.org/files/original/a"b<c>&d.stl', 'Sample', 'a.stl', 3);
        [$html] = $this->render([
            'threedviewer_foreground_color' => '"><script>alert(1)</script>',
            'threedviewer_background_color' => "red' onmouseover='x",
        ], $media);

        $this->assertStringContainsString(
            '<div class="threedviewer-stl-loading" id="threedviewer-stl-3"'
            . ' data-stl-url="//example.org/files/original/a&quot;b&lt;c&gt;&amp;d.stl"'
            . ' data-foreground-color="&quot;&gt;&lt;script&gt;alert(1)&lt;/script&gt;"'
            . ' data-background-color="red&#039; onmouseover=&#039;x"',
            $html
        );
        $this->assertStringNotContainsString('<script>', $html);
    }

    /**
     * The up axis and the lighting attributes follow the lighting mode on the same element, and the
     * lighting controls follow the element inside the container.
     */
    public function testOptionalAttributesAndControlsKeepTheirPlace(): void
    {
        [$html] = $this->render([
            'threedviewer_stl_up_axis' => 'z',
            'threedviewer_light_brightness' => 2,
            'threedviewer_lighting_controls' => true,
        ]);

        $this->assertStringContainsString(
            ' data-show-grid="false" data-lighting-mode="model" data-stl-up-axis="z" data-light-brightness="2"'
            . ' data-lighting-controls="true">Loading STL model...</div>'
            . '<div class="threedviewer-lighting-toolbar">',
            $html
        );
        $this->assertStringStartsWith(
            '<div class="threedviewer-stl-container"><div class="model-info">',
            $html
        );
        $this->assertStringEndsWith('</template></div></div>', $html, 'The controls close inside the container');
    }
}
