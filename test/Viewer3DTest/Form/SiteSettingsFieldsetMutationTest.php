<?php

declare(strict_types=1);

namespace Viewer3DTest\Form;

use PHPUnit\Framework\TestCase;
use ThreeDViewer\Form\SiteSettingsFieldset;

class SiteSettingsFieldsetMutationTest extends TestCase
{
    /** @var SiteSettingsFieldset */
    private $fieldset;

    protected function setUp(): void
    {
        $this->fieldset = new SiteSettingsFieldset();
        $this->fieldset->init();
    }

    public function testTheControlsSelectIsLabelled(): void
    {
        $this->assertSame(
            'Show lighting controls on viewers',
            $this->fieldset->get('threedviewer_lighting_controls')->getLabel()
        );
    }

    public function testLightsSaysASitesCustomLightsReplaceTheWholeRig(): void
    {
        $this->assertSame(
            'Custom lights below replace the module’s whole light rig on this site.',
            $this->fieldset->get('threedviewer_lights')->getOption('info')
        );
    }
}
