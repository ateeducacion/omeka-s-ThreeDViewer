<?php

declare(strict_types=1);

namespace Viewer3DTest\Doubles;

/**
 * A view whose 'setting' helper fails, as it does when Omeka's settings cannot be read.
 */
class MutationBFailingSettingsRenderer extends DummyPhpRenderer
{
    public function plugin($name)
    {
        if ($name === 'setting') {
            throw new \RuntimeException('Settings are unavailable');
        }
        return parent::plugin($name);
    }
}
