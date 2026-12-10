<?php

declare(strict_types=1);

namespace Viewer3DTest;

use Laminas\Mvc\Controller\AbstractController;
use Laminas\ServiceManager\ServiceManager;
use Omeka\Mvc\Controller\Plugin\Messenger;
use PHPUnit\Framework\TestCase;
use ThreeDViewer\Module;

/**
 * The configuration form's own rules apply on the server too: a request the form would refuse
 * stores nothing, and a blank optional field takes its default instead of an unusable value.
 */
class ModuleConfigValidationTest extends TestCase
{
    private const VALID = [
        'threedviewer_default_library' => 'model-viewer',
        'threedviewer_viewer_height' => '640',
        'threedviewer_foreground_color' => '#000000',
        'threedviewer_background_color' => '#ffffff',
        'threedviewer_babylon_camera' => 'arcRotate',
    ];

    private $settings;
    private $module;

    protected function setUp(): void
    {
        Messenger::$formErrors = [];
        $this->settings = new class {
            public $values = [];

            public function get($key, $default = null)
            {
                return $this->values[$key] ?? $default;
            }

            public function set($key, $value): void
            {
                $this->values[$key] = $value;
            }
        };
        $this->module = new Module();
        $this->module->setServiceLocator(new ServiceManager(['services' => [
            'Omeka\Settings' => $this->settings,
            'Config' => [],
        ]]));
    }

    /**
     * @return array<string,array{string,mixed}>
     */
    public function refusedValues(): array
    {
        return [
            'height below the minimum' => ['threedviewer_viewer_height', '99'],
            'height above the maximum' => ['threedviewer_viewer_height', '1201'],
            'height that is not a number' => ['threedviewer_viewer_height', '300px; } </style><script>'],
            'colour that is not a colour' => ['threedviewer_background_color', 'red; background: url(x)'],
            'foreground colour that is not a colour' => ['threedviewer_foreground_color', '#12345'],
            'unknown library' => ['threedviewer_default_library', 'evil'],
            'unknown camera' => ['threedviewer_babylon_camera', 'orbit"><script>'],
        ];
    }

    /**
     * @dataProvider refusedValues
     */
    public function testARequestTheFormWouldRefuseStoresNothing(string $key, $value): void
    {
        $result = $this->submit(array_merge(self::VALID, [$key => $value, 'threedviewer_auto_rotate' => '1']));

        $this->assertFalse($result, 'Omeka shows an error and keeps the form open');
        $this->assertSame([], $this->settings->values, 'No setting is stored, not even the valid ones');
        $this->assertCount(1, Messenger::$formErrors, 'The form errors are shown');
    }

    public function testAValidRequestIsStoredAsBefore(): void
    {
        $result = $this->submit(self::VALID);

        $this->assertNotFalse($result);
        $this->assertSame('640', $this->settings->values['threedviewer_viewer_height']);
        $this->assertSame('#ffffff', $this->settings->values['threedviewer_background_color']);
        $this->assertSame([], Messenger::$formErrors);
    }

    public function testTheLimitsThemselvesAreAccepted(): void
    {
        $this->assertNotFalse($this->submit(array_merge(self::VALID, ['threedviewer_viewer_height' => '100'])));
        $this->assertSame('100', $this->settings->values['threedviewer_viewer_height']);
        $this->assertNotFalse($this->submit(array_merge(self::VALID, ['threedviewer_viewer_height' => '1200'])));
        $this->assertSame('1200', $this->settings->values['threedviewer_viewer_height']);
    }

    public function testBlankOrMissingFieldsTakeTheirDefaults(): void
    {
        $defaults = include dirname(__DIR__, 2) . '/config/module.config.php';
        $defaults = $defaults['threedviewer']['settings'];

        $result = $this->submit(['threedviewer_viewer_height' => '', 'threedviewer_background_color' => '']);

        $this->assertNotFalse($result);
        // A blank height used to be stored as '' and render a viewer 0px high
        $this->assertSame(
            $defaults['threedviewer_viewer_height'],
            $this->settings->values['threedviewer_viewer_height']
        );
        $this->assertSame(
            $defaults['threedviewer_background_color'],
            $this->settings->values['threedviewer_background_color']
        );
        $this->assertSame(
            $defaults['threedviewer_foreground_color'],
            $this->settings->values['threedviewer_foreground_color']
        );
        $this->assertSame('model-viewer', $this->settings->values['threedviewer_default_library']);
        $this->assertSame('arcRotate', $this->settings->values['threedviewer_babylon_camera']);
    }

    /**
     * @param array<string,mixed> $post
     * @return mixed What handleConfigForm() returns: false refuses the submission
     */
    private function submit(array $post)
    {
        $controller = $this->getMockBuilder(AbstractController::class)
            ->disableOriginalConstructor()->onlyMethods(['params'])->getMock();
        $controller->method('params')->willReturn(new class ($post) {
            private $post;

            public function __construct(array $post)
            {
                $this->post = $post;
            }

            public function fromPost()
            {
                return $this->post;
            }
        });
        return $this->module->handleConfigForm($controller);
    }
}
