<?php

declare(strict_types=1);

namespace Viewer3DTest\Renderer;

use Omeka\Api\Representation\MediaRepresentation;
use PHPUnit\Framework\TestCase;
use ThreeDViewer\Media\FileRenderer\StlRenderer;
use ThreeDViewer\Media\FileRenderer\Viewer3DRenderer;
use Viewer3DTest\Doubles\DummyPhpRenderer;

/**
 * Values written into the markup are escaped for their context, whatever they contain.
 */
class OutputEscapingTest extends TestCase
{
    public function testTheFileLinkForOtherMediaKeepsItsUrlInsideTheAttribute(): void
    {
        $url = 'https://example.org/files/original/x" onmouseover="alert(1)&y=<b>.pdf';
        $media = new MediaRepresentation($url, 'Title', 'x.pdf');

        $html = (new Viewer3DRenderer())->render(new DummyPhpRenderer(), $media);

        $link = $this->parse($html)->getElementsByTagName('a')->item(0);
        $this->assertNotNull($link);
        $this->assertSame($url, $link->getAttribute('href'));
        $this->assertFalse($link->hasAttribute('onmouseover'), 'The URL cannot add an attribute');
        $this->assertSame(['href', 'title'], $this->attributeNames($link));
        $image = $this->parse($html)->getElementsByTagName('img')->item(0);
        $this->assertSame(['src', 'alt'], $this->attributeNames($image));
    }

    public function testTheInfoPanelTextIsNotReadAsMarkup(): void
    {
        $view = new class extends DummyPhpRenderer {
            public function translate(string $message): string
            {
                return '<b>' . $message . '</b> & "more"';
            }
        };
        $media = new MediaRepresentation('https://example.org/m.stl', 'Model', 'm.stl');

        $html = (new StlRenderer())->render($view, $media);

        $document = $this->parse($html);
        $panel = null;
        foreach ($document->getElementsByTagName('div') as $div) {
            if ($div->getAttribute('class') === 'model-info') {
                $panel = $div;
            }
        }
        $this->assertNotNull($panel, 'The info panel is shown');
        $this->assertSame(0, $panel->getElementsByTagName('b')->length, 'A translation cannot add elements');
        $this->assertStringContainsString('<b>', $panel->textContent, 'It shows as the text it is');
    }

    private function parse(string $html): \DOMDocument
    {
        $document = new \DOMDocument();
        $previous = libxml_use_internal_errors(true);
        $document->loadHTML('<?xml encoding="UTF-8"><body>' . $html . '</body>');
        libxml_clear_errors();
        libxml_use_internal_errors($previous);
        return $document;
    }

    /**
     * @return string[]
     */
    private function attributeNames(\DOMElement $element): array
    {
        $names = [];
        foreach ($element->attributes as $attribute) {
            $names[] = $attribute->name;
        }
        return $names;
    }
}
