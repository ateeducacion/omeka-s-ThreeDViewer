<?php

declare(strict_types=1);

namespace Viewer3DTest\Doubles;

/**
 * A view renderer that also records the type each script is loaded with, and can make the
 * 'setting' plugin fail, as it does where Omeka cannot read the settings.
 */
class MutationPhpRenderer extends DummyPhpRenderer
{
    /** @var object */
    private $scripts;

    /** @var bool */
    private $settingFails = false;

    public function __construct()
    {
        parent::__construct();
        $this->scripts = new class {
            /** @var array<int, string> */
            public array $files = [];
            /** @var array<int, array{0: string, 1: mixed}> Each script with the type it is loaded as */
            public array $typed = [];
            public function appendFile(string $url, $type = null): void
            {
                $this->files[] = $url;
                $this->typed[] = [$url, $type];
            }
            public function appendScript(string $script): void
            {
            }
        };
    }

    public function failSettings(): void
    {
        $this->settingFails = true;
    }

    public function headScript()
    {
        return $this->scripts;
    }

    public function plugin($name)
    {
        if ($name === 'setting' && $this->settingFails) {
            throw new \RuntimeException('settings unavailable');
        }
        return parent::plugin($name);
    }
}
