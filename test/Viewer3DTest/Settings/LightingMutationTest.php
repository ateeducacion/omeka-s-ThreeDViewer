<?php

declare(strict_types=1);

namespace Viewer3DTest\Settings;

use PHPUnit\Framework\TestCase;
use ThreeDViewer\Settings\Lighting;

class LightingMutationTest extends TestCase
{
    /** @var array<string,mixed>|null */
    private $savedDefaults;

    protected function tearDown(): void
    {
        if ($this->savedDefaults !== null) {
            $this->setDefaults($this->savedDefaults);
            $this->savedDefaults = null;
        }
    }

    public function testABlankSiteLightsKeepsTheModulesCustomRig(): void
    {
        $module = function (string $key) {
            return $key === 'threedviewer_lights' ? 'custom' : null;
        };
        foreach (['' => '', 'null' => null, 'unknown' => 'other'] as $label => $siteLights) {
            $site = function (string $key) use ($siteLights) {
                return $key === 'threedviewer_lights' ? $siteLights : null;
            };
            $this->assertSame(
                'custom',
                Lighting::resolve($module, $site)['threedviewer_lights'],
                "A site Lights of {$label} keeps the module's"
            );
        }
    }

    public function testASiteMayChooseEitherLights(): void
    {
        $module = function (string $key) {
            return $key === 'threedviewer_lights' ? 'custom' : null;
        };
        $site = function (string $key) {
            return $key === 'threedviewer_lights' ? 'default' : null;
        };
        $this->assertSame('default', Lighting::resolve($module, $site)['threedviewer_lights']);
    }

    public function testRigKeysAreAList(): void
    {
        $keys = Lighting::rigKeys();
        $this->assertSame(array_values($keys), $keys);
        $this->assertSame('threedviewer_light_ambient_color', $keys[0]);
    }

    /**
     * @dataProvider controlValues
     */
    public function testControlsAreOnOnlyForATrueValue($value, bool $expected): void
    {
        $this->assertSame(
            $expected,
            Lighting::normalise(['threedviewer_lighting_controls' => $value])['threedviewer_lighting_controls']
        );
    }

    public function controlValues(): array
    {
        return [
            'true' => [true, true],
            'integer 1' => [1, true],
            'string 1' => ['1', true],
            'integer 0' => [0, false],
            'integer 2' => [2, false],
            'string 0' => ['0', false],
            'false' => [false, false],
        ];
    }

    public function testMissingControlsTakeTheDefaultButAnyGivenValueDecides(): void
    {
        $this->savedDefaults = Lighting::defaults();
        $this->setDefaults(['threedviewer_lighting_controls' => true] + $this->savedDefaults);

        $this->assertTrue(Lighting::normalise([])['threedviewer_lighting_controls'], 'Missing: the default');
        $this->assertFalse(
            Lighting::normalise(['threedviewer_lighting_controls' => '0'])['threedviewer_lighting_controls'],
            'Turned off, whatever the default'
        );
    }

    /**
     * @dataProvider notWholeColours
     */
    public function testAColourMustBeTheWholeValue(string $colour): void
    {
        $this->assertSame(
            Lighting::defaults()['threedviewer_light_1_color'],
            Lighting::normalise(['threedviewer_light_1_color' => $colour])['threedviewer_light_1_color']
        );
    }

    public function notWholeColours(): array
    {
        return [
            'text before' => ['x#abcdef'],
            'quote before' => ['"#abcdef'],
            'digit after' => ['#abcdef0'],
            'markup after' => ['#abcdef"><script>'],
        ];
    }

    public function testAnglesAreRoundedToTheNearestDegree(): void
    {
        $clean = Lighting::normalise([
            'threedviewer_light_1_azimuth' => '10.4',
            'threedviewer_light_1_elevation' => '-10.4',
            'threedviewer_light_count' => '2.4',
        ]);
        $this->assertSame(10, $clean['threedviewer_light_1_azimuth']);
        $this->assertSame(-10, $clean['threedviewer_light_1_elevation']);
        $this->assertSame(2, $clean['threedviewer_light_count']);
    }

    private function setDefaults(array $defaults): void
    {
        $property = new \ReflectionProperty(Lighting::class, 'defaults');
        $property->setAccessible(true);
        $property->setValue(null, $defaults);
    }
}
