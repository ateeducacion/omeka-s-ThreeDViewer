<?php

declare(strict_types=1);

namespace Viewer3DTest;

use Laminas\EventManager\Event;
use Laminas\InputFilter\InputFilter;
use Laminas\Mvc\Controller\AbstractController;
use Laminas\ServiceManager\ServiceManager;
use Laminas\View\Renderer\PhpRenderer;
use Omeka\Mvc\Controller\Plugin\Messenger;
use PHPUnit\Framework\TestCase;
use ThreeDViewer\Module;

class ModuleMutationTest extends TestCase
{
    private const BASE_POST = [
        'threedviewer_viewer_height' => 500,
        'threedviewer_foreground_color' => '#000000',
        'threedviewer_background_color' => '#ffffff',
    ];

    private $settings;
    private $services;
    private $module;

    protected function setUp(): void
    {
        Messenger::$warnings = [];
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
        $this->services = new ServiceManager(['services' => [
            'Omeka\Settings' => $this->settings,
            'Config' => [],
        ]]);
        $this->module = new Module();
        $this->module->setServiceLocator($this->services);
    }

    protected function tearDown(): void
    {
        Messenger::$warnings = [];
    }

    public function testInstallAddsThe3DTypesAndKeepsTheSitesOwnAsAList(): void
    {
        $this->settings->values['media_type_whitelist'] = [3 => 'image/png', 7 => 'model/stl', 9 => 'image/jpeg'];
        $this->settings->values['extension_whitelist'] = [2 => 'png', 5 => 'glb', 8 => 'jpg'];

        $this->module->install($this->services);

        $this->assertSame(
            [
                'image/png', 'model/stl', 'image/jpeg',
                'application/octet-stream', 'model/gltf+json', 'model/gltf-binary',
            ],
            $this->settings->values['media_type_whitelist']
        );
        $this->assertSame(['png', 'glb', 'jpg', 'stl', 'gltf'], $this->settings->values['extension_whitelist']);
    }

    public function testInstallOnAnEmptyWhitelistAddsEach3DType(): void
    {
        $this->module->install($this->services);
        $this->module->install($this->services);

        // STL files are often detected as application/octet-stream, which the module renders too
        $this->assertSame(
            ['application/octet-stream', 'model/stl', 'model/gltf+json', 'model/gltf-binary'],
            $this->settings->values['media_type_whitelist']
        );
        $this->assertSame(['stl', 'glb', 'gltf'], $this->settings->values['extension_whitelist']);
    }

    public function testUninstallWarnsThatTheModuleIsUninstalled(): void
    {
        $this->module->uninstall($this->services);

        $this->assertCount(1, Messenger::$warnings);
        $this->assertSame('ThreeDViewer module uninstalled.', (string) Messenger::$warnings[0]);
    }

    public function testTheSiteEnvironmentUrlErrorSaysWhatUrlIsUsable(): void
    {
        $inputFilter = new InputFilter();
        $this->module->addSiteSettingsInputFilters(
            new Event('form.add_input_filters', null, ['inputFilter' => $inputFilter])
        );
        $input = $inputFilter->get('threedviewer_model_viewer_environment_url');
        $input->setValue('javascript:alert(1)');

        $this->assertFalse($input->isValid());
        $this->assertSame(
            ['The custom environment image URL must start with http://, https:// or /.'],
            array_values($input->getMessages())
        );
    }

    public function testTheConfigFormIsRenderedWithoutItsOwnFormTag(): void
    {
        // Omeka's module configuration page wraps the fields in its own form
        $renderer = new class extends PhpRenderer {
            public $wrap;

            public function formCollection($form, $wrap)
            {
                $this->wrap = $wrap;
                return '';
            }
        };
        $this->module->getConfigForm($renderer);
        $this->assertFalse($renderer->wrap);

        $grouped = new class extends PhpRenderer {
            public $wrap;

            public function getHelperPluginManager()
            {
                return new class {
                    public function has($name)
                    {
                        return $name === 'formCollectionElementGroups';
                    }
                };
            }

            public function formCollectionElementGroups($form, $wrap)
            {
                $this->wrap = $wrap;
                return '';
            }
        };
        $this->module->getConfigForm($grouped);
        $this->assertFalse($grouped->wrap);
    }

    public function testSubmissionSavesTheGeneralSettings(): void
    {
        $this->submit([
            'threedviewer_default_library' => 'babylon',
            'threedviewer_viewer_height' => '720',
            'threedviewer_foreground_color' => '#112233',
            'threedviewer_background_color' => '#445566',
            'threedviewer_show_grid' => '1',
            'threedviewer_babylon_camera' => 'universal',
            'threedviewer_babylon_enable_xr' => '1',
            'threedviewer_babylon_show_toolbar' => '1',
        ]);
        $values = $this->settings->values;
        $this->assertSame('babylon', $values['threedviewer_default_library']);
        $this->assertSame('720', $values['threedviewer_viewer_height']);
        $this->assertSame('#112233', $values['threedviewer_foreground_color']);
        $this->assertSame('#445566', $values['threedviewer_background_color']);
        $this->assertTrue($values['threedviewer_show_grid']);
        $this->assertSame('universal', $values['threedviewer_babylon_camera']);
        $this->assertTrue($values['threedviewer_babylon_enable_xr']);
        $this->assertTrue($values['threedviewer_babylon_show_toolbar']);
    }

    /**
     * @dataProvider uncheckedBoxes
     */
    public function testUncheckedOrMissingBoxesAreSavedOff(array $post): void
    {
        $this->settings->values['threedviewer_babylon_enable_xr'] = true;
        $this->settings->values['threedviewer_babylon_show_toolbar'] = true;
        $this->settings->values['threedviewer_show_grid'] = true;

        $this->submit($post + self::BASE_POST);

        $this->assertFalse($this->settings->values['threedviewer_babylon_enable_xr']);
        $this->assertFalse($this->settings->values['threedviewer_babylon_show_toolbar']);
        $this->assertFalse($this->settings->values['threedviewer_show_grid']);
    }

    public function uncheckedBoxes(): array
    {
        return [
            'unchecked' => [[
                'threedviewer_babylon_enable_xr' => '0',
                'threedviewer_babylon_show_toolbar' => '0',
                'threedviewer_show_grid' => '0',
            ]],
            'missing' => [[]],
        ];
    }

    public function testMissingLibraryAndCameraAreSavedAsTheirDefaults(): void
    {
        $this->settings->values['threedviewer_default_library'] = 'babylon';
        $this->settings->values['threedviewer_babylon_camera'] = 'universal';

        $this->submit(self::BASE_POST);

        $this->assertSame('model-viewer', $this->settings->values['threedviewer_default_library']);
        $this->assertSame('arcRotate', $this->settings->values['threedviewer_babylon_camera']);
    }

    private function submit(array $post): void
    {
        $controller = $this->getMockBuilder(AbstractController::class)
            ->disableOriginalConstructor()->onlyMethods(['params'])->getMock();
        $params = new class ($post) {
            private $post;

            public function __construct(array $post)
            {
                $this->post = $post;
            }

            public function fromPost()
            {
                return $this->post;
            }
        };
        $controller->method('params')->willReturn($params);
        $this->module->handleConfigForm($controller);
    }
}
