<?php

declare(strict_types=1);

namespace Viewer3DTest\Renderer;

use Omeka\Api\Representation\MediaRepresentation;
use PHPUnit\Framework\TestCase;
use ThreeDViewer\Media\FileRenderer\BabylonRenderer;
use Viewer3DTest\Doubles\DummyPhpRenderer;
use Viewer3DTest\Doubles\MutationBHtml;

class BabylonRendererMutationTest extends TestCase
{
    use MutationBHtml;

    private function render(DummyPhpRenderer $view, array $settings = [], int $id = 42): string
    {
        $view->setSettings($settings);
        $media = new MediaRepresentation('https://example.org/files/original/scene.gltf', 'Scene', 'scene.gltf', $id);
        return (new BabylonRenderer())->render($view, $media, []);
    }

    /**
     * One container holding, in order, the info panel, the loading message babylon-viewer.js finds
     * by data-loading-id, and the canvas, which holds nothing.
     */
    public function testTheContainerHoldsTheInfoTheLoadingMessageAndTheCanvas(): void
    {
        $html = $this->render(new DummyPhpRenderer(), ['threedviewer_show_grid' => true]);
        $this->assertClosesEveryElement($html);
        $xpath = $this->parse($html);

        $top = $this->topLevel($xpath);
        $this->assertCount(1, $top, 'Everything is inside the container');
        $this->assertSame([
            'div class="threedviewer-babylon-container"',
            '  div class="model-info" | Babylon.js Viewer - Use mouse to rotate, zoom and pan',
            '  div class="grid-overlay"',
            '  div class="babylon-loading" id="babylon-loading-42" | Loading 3D model...',
        ], array_slice($this->outline($top[0]), 0, 4));

        $canvas = $this->one($xpath, '/html/body/div/canvas');
        $this->assertSame('babylon-canvas-42', $canvas->getAttribute('id'));
        $this->assertSame('threedviewer-babylon-canvas', $canvas->getAttribute('class'));
        $this->assertSame('babylon-loading-42', $canvas->getAttribute('data-loading-id'));
        $this->assertSame(0, $canvas->childNodes->length, 'The canvas holds nothing');
        $this->assertNull($canvas->nextSibling, 'Nothing follows the canvas without lighting controls');
        $this->assertSame(
            $canvas->getAttribute('data-loading-id'),
            $this->one($xpath, '//div[@class="babylon-loading"]')->getAttribute('id'),
            'The canvas finds its loading message'
        );
    }

    /**
     * A page that shows the same media twice gets a second canvas and loading message of its own;
     * the first keeps the plain ids.
     */
    public function testTheSameMediaTwiceGetsItsOwnIds(): void
    {
        $view = new DummyPhpRenderer();
        $first = $this->parse($this->render($view, ['threedviewer_lighting_controls' => true]));
        $second = $this->parse($this->render($view, ['threedviewer_lighting_controls' => true]));
        $other = $this->parse($this->render($view, ['threedviewer_lighting_controls' => true], 7));

        foreach ([[$first, '42'], [$second, '42-2'], [$other, '7']] as [$xpath, $id]) {
            $canvas = $this->one($xpath, '//canvas');
            $this->assertSame('babylon-canvas-' . $id, $canvas->getAttribute('id'));
            $this->assertSame('babylon-loading-' . $id, $canvas->getAttribute('data-loading-id'));
            $loading = $this->one($xpath, '//div[@class="babylon-loading"]');
            $this->assertSame('babylon-loading-' . $id, $loading->getAttribute('id'));
            $this->assertSame(
                'babylon-canvas-' . $id,
                $this->one($xpath, '//div[@class="threedviewer-lighting"]')->getAttribute('data-threedviewer-target')
            );
        }
    }

    public function testTheContainerStyleTakesTheHeightAndBackground(): void
    {
        $view = new DummyPhpRenderer();
        $this->render($view, ['threedviewer_viewer_height' => 640, 'threedviewer_background_color' => '#112233']);
        $styles = implode("\n", $view->headStyle()->styles);

        $this->assertMatchesRegularExpression(
            '/\.threedviewer-babylon-container \{\s*position: relative;\s*width: 100%;\s*height: 640px;'
                . '\s*background-color: #112233;\s*overflow: hidden;\s*\}/',
            $styles
        );
        foreach (['.threedviewer-babylon-canvas', '.babylon-loading', '.hidden'] as $rule) {
            $this->assertMatchesRegularExpression('/' . preg_quote($rule, '/') . ' \{[^}]+\}/', $styles, $rule);
        }
    }

    /**
     * The height is a whole number of pixels, whatever was stored: nothing else can reach the
     * style sheet through it.
     */
    public function testTheHeightIsAWholeNumberOfPixels(): void
    {
        $view = new DummyPhpRenderer();
        $this->render($view, ['threedviewer_viewer_height' => '480.7']);
        $this->assertStringContainsString('height: 480px;', implode("\n", $view->headStyle()->styles));

        $view = new DummyPhpRenderer();
        $this->render($view, ['threedviewer_viewer_height' => '300px; } </style><script>alert(1)</script>']);
        $styles = implode("\n", $view->headStyle()->styles);
        $this->assertStringContainsString('height: 300px;', $styles);
        $this->assertStringNotContainsString('</style', $styles);
        $this->assertStringNotContainsString('<script', $styles);
    }

    /**
     * Settings that are written into attributes come back from the page exactly as stored, and a
     * background colour cannot close the style sheet.
     */
    public function testHostileSettingsAreEscaped(): void
    {
        $hostile = '#fff" onload="alert(1)"></canvas></style><script>alert(2)</script>&amp;';
        $view = new DummyPhpRenderer();
        $html = $this->render($view, [
            'threedviewer_background_color' => $hostile,
            'threedviewer_babylon_camera' => $hostile,
        ]);
        $xpath = $this->parse($html);

        $this->assertSame(0, $xpath->query('//script')->length);
        $canvas = $this->one($xpath, '//canvas');
        $this->assertFalse($canvas->hasAttribute('onload'));
        $this->assertSame($hostile, $canvas->getAttribute('data-background-color'));
        $this->assertSame($hostile, $canvas->getAttribute('data-camera'));
        $this->assertStringNotContainsString('</style', implode("\n", $view->headStyle()->styles));
    }

    /**
     * The STL up axis and the lighting attributes are attributes of the canvas, and the lighting
     * controls follow it.
     */
    public function testStlUpAxisAndLightingStayOnTheCanvas(): void
    {
        $view = new DummyPhpRenderer();
        $view->setSettings([
            'threedviewer_stl_up_axis' => 'z',
            'threedviewer_light_brightness' => 2,
            'threedviewer_lighting_controls' => true,
        ]);
        $media = new MediaRepresentation('https://example.org/files/original/mesh.stl', 'Mesh', 'mesh.stl', 9);
        $html = (new BabylonRenderer())->render($view, $media, []);
        $this->assertClosesEveryElement($html);
        $xpath = $this->parse($html);

        $canvas = $this->one($xpath, '//canvas');
        $this->assertSame('babylon-loading-9', $canvas->getAttribute('data-loading-id'));
        $this->assertSame('z', $canvas->getAttribute('data-stl-up-axis'));
        $this->assertSame('2', $canvas->getAttribute('data-light-brightness'));
        $this->assertSame('true', $canvas->getAttribute('data-lighting-controls'));
        $this->assertSame(0, $canvas->childNodes->length);
        $this->assertSame('div', $canvas->nextSibling->nodeName);
        $this->assertSame('threedviewer-lighting-toolbar', $canvas->nextSibling->getAttribute('class'));
        $this->assertSame($canvas->parentNode, $this->one($xpath, '//div[@class="threedviewer-lighting"]')->parentNode);
    }
}
