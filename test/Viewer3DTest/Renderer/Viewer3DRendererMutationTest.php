<?php

declare(strict_types=1);

namespace Viewer3DTest\Renderer;

use Omeka\Api\Representation\MediaRepresentation;
use PHPUnit\Framework\TestCase;
use ThreeDViewer\Media\FileRenderer\Viewer3DRenderer;
use Viewer3DTest\Doubles\MutationPhpRenderer;

/**
 * Which viewer Viewer3DRenderer picks for a media, and the plain file link it falls back to for
 * media that is not a 3D model.
 */
class Viewer3DRendererMutationTest extends TestCase
{
    private function render(string $file, array $settings = [], ?MutationPhpRenderer $view = null): array
    {
        $view = $view ?: new MutationPhpRenderer();
        $view->setSettings($settings);
        $media = new MediaRepresentation('https://example.org/files/original/' . $file, 'Sample', $file);
        return [(new Viewer3DRenderer())->render($view, $media, []), $view];
    }

    /**
     * @dataProvider notModels
     */
    public function testOtherMediaGetsALinkToTheFileWithTheDefaultThumbnail(string $file): void
    {
        [$html, $view] = $this->render($file);

        $this->assertSame(
            '<div class="media-render file">'
            . '<a href="https://example.org/files/original/' . $file . '" title="' . $file . '">'
            . '<img src="/modules/Omeka/thumbnails/default.png" alt="">'
            . '</a></div>',
            $html
        );
        $this->assertSame([], $view->headScript()->files, 'No viewer scripts for a plain file');
        $this->assertSame([], $view->headLink()->files);
    }

    public function notModels(): array
    {
        return [
            'PDF' => ['document.pdf'],
            'image' => ['photo.JPG'],
            'another 3D format' => ['model.obj'],
            'a 3D name with another extension' => ['model.glb.zip'],
            'no extension' => ['README'],
        ];
    }

    public function testTheFallbackTitleIsEscaped(): void
    {
        [$html] = $this->render('a"b&c.pdf');

        $this->assertStringContainsString(' title="a&quot;b&amp;c.pdf">', $html);
    }

    /**
     * @dataProvider models
     */
    public function testModelsPickTheirViewerWhateverTheExtensionCase(
        string $file,
        string $library,
        string $marker
    ): void {
        [$html] = $this->render($file, ['threedviewer_default_library' => $library]);

        $this->assertStringContainsString($marker, $html, "$file with $library");
        $this->assertStringNotContainsString('media-render file', $html);
    }

    public function models(): array
    {
        $modelViewer = '<model-viewer ';
        $stl = '<div class="threedviewer-stl-container">';
        $babylon = 'class="threedviewer-babylon-canvas"';
        return [
            'glb' => ['model.glb', 'model-viewer', $modelViewer],
            'GLB' => ['MODEL.GLB', 'model-viewer', $modelViewer],
            'gltf' => ['model.gltf', 'model-viewer', $modelViewer],
            'GLTF' => ['Model.GlTf', 'model-viewer', $modelViewer],
            'stl' => ['mesh.stl', 'model-viewer', $stl],
            'STL' => ['MESH.STL', 'model-viewer', $stl],
            'STL with Babylon' => ['MESH.STL', 'babylon', $babylon],
            'GLB with Babylon' => ['MODEL.GLB', 'babylon', $babylon],
        ];
    }

    public function testAnUnknownLibraryFallsBackToModelViewer(): void
    {
        [$html] = $this->render('model.glb', ['threedviewer_default_library' => 'three.js']);
        $this->assertStringContainsString('<model-viewer ', $html);

        [$html] = $this->render('mesh.stl', ['threedviewer_default_library' => 'three.js']);
        $this->assertStringContainsString('<div class="threedviewer-stl-container">', $html);
    }

    /**
     * Where the settings cannot be read, the model is still shown with the default library, and the
     * reason is logged.
     */
    public function testUnreadableSettingsFallBackToModelViewerAndAreLogged(): void
    {
        $log = tempnam(sys_get_temp_dir(), 'threedviewer-log');
        $previous = ini_set('error_log', $log);
        try {
            $view = new MutationPhpRenderer();
            $view->failSettings();
            [$html] = $this->render('model.glb', [], $view);
            $logged = (string) file_get_contents($log);
        } finally {
            ini_set('error_log', (string) $previous);
            unlink($log);
        }

        $this->assertStringContainsString('<model-viewer ', $html);
        $this->assertStringContainsString('Error getting viewer library: settings unavailable', $logged);
    }
}
