<?php

declare(strict_types=1);

namespace Viewer3DTest\Doubles;

use Laminas\View\Renderer\PhpRenderer;
use Omeka\Api\Representation\MediaRepresentation;
use ThreeDViewer\Media\FileRenderer\Abstract3DRenderer;

/**
 * A renderer that opens Abstract3DRenderer's helpers to tests, as a renderer that extends it
 * uses them.
 */
class MutationBExposedRenderer extends Abstract3DRenderer
{
    public function render(PhpRenderer $view, MediaRepresentation $media, array $options = []): string
    {
        return '';
    }

    public function viewerConfig(PhpRenderer $view): array
    {
        return $this->getViewerConfig($view);
    }

    public function readerOfSiteSettings(PhpRenderer $view): ?callable
    {
        return $this->siteSettingReader($view);
    }

    public function lightingAttributes(PhpRenderer $view, array $config, bool $withBrightness = true): string
    {
        return $this->renderLightingAttributes($view, $config, $withBrightness);
    }

    public function svgIcon(string $name, string $class = ''): string
    {
        return $this->icon($name, $class);
    }

    public function suffix(PhpRenderer $view, MediaRepresentation $media): string
    {
        return $this->idSuffix($view, $media);
    }

    /**
     * @param int|float $number
     */
    public function number($number): string
    {
        return $this->formatNumber($number);
    }

    public function infoPanel(PhpRenderer $view, string $title, bool $showGrid): string
    {
        return $this->renderInfoPanel($view, $title, $showGrid);
    }
}
