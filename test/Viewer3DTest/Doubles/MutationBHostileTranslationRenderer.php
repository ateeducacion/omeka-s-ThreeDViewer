<?php

declare(strict_types=1);

namespace Viewer3DTest\Doubles;

/**
 * A view whose translations carry characters that are markup in HTML, as a translation may,
 * so that tests can check every translated string is escaped where it is written out.
 */
class MutationBHostileTranslationRenderer extends DummyPhpRenderer
{
    public const TAIL = ' "q\' <b>&amp';

    public function translate(string $message): string
    {
        return $message . self::TAIL;
    }
}
