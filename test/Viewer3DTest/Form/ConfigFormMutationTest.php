<?php

declare(strict_types=1);

namespace Viewer3DTest\Form;

use Laminas\Form\Element;
use PHPUnit\Framework\TestCase;
use ThreeDViewer\Form\ConfigForm;
use ThreeDViewer\Settings\Lighting;

class ConfigFormMutationTest extends TestCase
{
    /** @var ConfigForm */
    private $form;

    protected function setUp(): void
    {
        $this->form = new ConfigForm();
        $this->form->init();
    }

    public function testEveryFieldHasALabel(): void
    {
        foreach ($this->form->getElements() as $name => $element) {
            $label = $element->getLabel();
            $this->assertIsString($label, $name);
            $this->assertNotSame('', $label, $name);
        }
    }

    public function testFieldsAreLabelledForWhatTheySet(): void
    {
        $labels = [
            'threedviewer_default_library' => '3D viewer library',
            'threedviewer_viewer_height' => 'Viewer Height (px)',
            'threedviewer_auto_rotate' => 'Auto-rotate models',
            'threedviewer_foreground_color' => 'Foreground Color',
            'threedviewer_background_color' => 'Background Color',
            'threedviewer_show_grid' => 'Show Grid',
            'threedviewer_stl_up_axis' => 'STL up axis',
            'threedviewer_lighting_mode' => 'Lighting',
            'threedviewer_light_brightness' => 'Brightness',
            'threedviewer_lighting_controls' => 'Show lighting controls on viewers',
            'threedviewer_lights' => 'Lights',
            'threedviewer_light_ambient_color' => 'Ambient light colour',
            'threedviewer_light_ambient_strength' => 'Ambient light strength',
            'threedviewer_light_count' => 'Number of lights',
            'threedviewer_model_viewer_environment' => 'model-viewer environment',
            'threedviewer_model_viewer_environment_url' => 'Custom environment image',
            'threedviewer_model_viewer_shadow_intensity' => 'model-viewer shadow strength',
            'threedviewer_model_viewer_shadow_softness' => 'model-viewer shadow softness',
            'threedviewer_babylon_camera' => 'Babylon.js camera type',
            'threedviewer_babylon_lighting' => 'Babylon.js lighting preset',
            'threedviewer_babylon_environment' => 'Babylon.js environment',
            'threedviewer_babylon_enable_xr' => 'Enable WebXR (VR/AR) when available',
            'threedviewer_babylon_show_toolbar' => 'Show Babylon.js toolbar',
        ];
        for ($n = 1; $n <= Lighting::MAX_LIGHTS; $n++) {
            // Each light's group names the light, so its fields share their labels
            $labels["threedviewer_light_{$n}_color"] = 'Colour';
            $labels["threedviewer_light_{$n}_strength"] = 'Strength';
            $labels["threedviewer_light_{$n}_azimuth"] = 'Direction (degrees round)';
            $labels["threedviewer_light_{$n}_elevation"] = 'Height (degrees)';
        }
        foreach ($labels as $name => $label) {
            $this->assertSame($label, $this->form->get($name)->getLabel(), $name);
        }
    }

    public function testSelectsOfferEveryChoiceTheViewersKnow(): void
    {
        $options = function (string $name): array {
            return array_keys($this->form->get($name)->getValueOptions());
        };
        $this->assertSame(['model-viewer', 'babylon'], $options('threedviewer_default_library'));
        $this->assertSame(['arcRotate', 'universal', 'firstPerson'], $options('threedviewer_babylon_camera'));
        $this->assertSame(
            ['hemispheric', 'directional', 'point', 'environment'],
            $options('threedviewer_babylon_lighting')
        );
        foreach ($this->form->getElements() as $name => $element) {
            if (!$element instanceof Element\Select) {
                continue;
            }
            foreach ($element->getValueOptions() as $value => $label) {
                $this->assertIsString($label, "{$name}: {$value}");
                $this->assertNotSame('', $label, "{$name}: {$value}");
            }
        }
    }

    public function testLightCountsAreLabelledWithTheirNumber(): void
    {
        $this->assertSame(
            [1 => '1', 2 => '2', 3 => '3', 4 => '4'],
            $this->form->get('threedviewer_light_count')->getValueOptions()
        );
    }

    public function testViewerHeightIsAnOptionalNumberFrom100To1200StartingAtTheDefault(): void
    {
        $element = $this->form->get('threedviewer_viewer_height');
        $this->assertInstanceOf(Element\Number::class, $element);
        $this->assertNotTrue($element->getAttribute('required'), 'Not required in the browser');
        $this->assertSame(100, $element->getAttribute('min'));
        $this->assertSame(1200, $element->getAttribute('max'));
        $this->assertSame(Lighting::defaults()['threedviewer_viewer_height'], $element->getValue());

        $input = $this->form->getInputFilter()->get('threedviewer_viewer_height');
        foreach ([99 => false, 100 => true, 500 => true, 1200 => true, 1201 => false] as $height => $valid) {
            $input->setValue($height);
            $this->assertSame($valid, $input->isValid(), (string) $height);
        }
    }

    public function testColoursAreOptional(): void
    {
        foreach (['threedviewer_foreground_color', 'threedviewer_background_color'] as $name) {
            $element = $this->form->get($name);
            $this->assertInstanceOf(Element\Color::class, $element, $name);
            $this->assertNotTrue($element->getAttribute('required'), $name);
        }
    }

    public function testCheckboxesSubmitZeroWhenUncheckedAndStartUnchecked(): void
    {
        foreach ([
            'threedviewer_auto_rotate',
            'threedviewer_show_grid',
            'threedviewer_babylon_enable_xr',
            'threedviewer_babylon_show_toolbar',
        ] as $name) {
            $element = $this->form->get($name);
            $this->assertInstanceOf(Element\Checkbox::class, $element, $name);
            $this->assertTrue($element->useHiddenElement(), "{$name}: an unchecked box still submits 0");
            $this->assertSame('0', $element->getUncheckedValue(), $name);
            $this->assertSame('1', $element->getCheckedValue(), $name);
            $this->assertFalse($element->isChecked(), $name);
        }
        $controls = $this->form->get('threedviewer_lighting_controls');
        $this->assertTrue($controls->useHiddenElement(), 'An unchecked box still submits 0');
    }

    public function testEveryLightShowsFromItsOwnNumberOfLights(): void
    {
        for ($n = 1; $n <= Lighting::MAX_LIGHTS; $n++) {
            foreach (['color', 'strength', 'azimuth', 'elevation'] as $property) {
                $element = $this->form->get("threedviewer_light_{$n}_{$property}");
                $message = "{$n} {$property}";
                $this->assertSame('threedviewer_light_count', $element->getAttribute('data-show-if'), $message);
                $this->assertSame((string) $n, $element->getAttribute('data-show-if-min'), $message);
            }
        }
    }
}
