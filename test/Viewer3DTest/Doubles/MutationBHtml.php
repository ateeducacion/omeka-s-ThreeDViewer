<?php

declare(strict_types=1);

namespace Viewer3DTest\Doubles;

/**
 * Reads rendered markup as a document, as a browser does, for tests on its structure.
 */
trait MutationBHtml
{
    /**
     * The elements a fragment of markup parses to, under the body of a document.
     */
    private function parse(string $html): \DOMXPath
    {
        $document = new \DOMDocument();
        $previous = libxml_use_internal_errors(true);
        $document->loadHTML(
            '<!DOCTYPE html><html><head><meta charset="utf-8"></head><body>' . $html . '</body></html>'
        );
        libxml_clear_errors();
        libxml_use_internal_errors($previous);
        return new \DOMXPath($document);
    }

    /**
     * The one element a query finds.
     */
    private function one(\DOMXPath $xpath, string $query, ?\DOMNode $context = null): \DOMElement
    {
        $nodes = $context === null ? $xpath->query($query) : $xpath->query($query, $context);
        $this->assertSame(1, $nodes->length, 'Exactly one match for ' . $query);
        $node = $nodes->item(0);
        $this->assertInstanceOf(\DOMElement::class, $node);
        return $node;
    }

    /**
     * An element's attributes, sorted by name.
     *
     * @return array<string,string>
     */
    private function attributes(\DOMElement $element): array
    {
        $attributes = [];
        foreach ($element->attributes as $attribute) {
            $attributes[$attribute->nodeName] = $attribute->nodeValue;
        }
        ksort($attributes);
        return $attributes;
    }

    /**
     * An element and what it holds, one line per element, indented by depth: the tag, its
     * attributes and its own text. Icons are given by the kinds of shape they draw, not their paths.
     *
     * @return string[]
     */
    private function outline(\DOMElement $element, int $depth = 0): array
    {
        $line = str_repeat('  ', $depth) . $element->nodeName;
        foreach ($this->attributes($element) as $name => $value) {
            $line .= ' ' . $name . '=' . json_encode($value, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE);
        }
        $text = '';
        foreach ($element->childNodes as $child) {
            if ($child instanceof \DOMText) {
                $text .= $child->nodeValue;
            }
        }
        if (trim($text) !== '') {
            $line .= ' | ' . trim($text);
        }
        $lines = [$line];
        if ($element->nodeName === 'svg') {
            $shapes = [];
            foreach ($element->childNodes as $child) {
                if ($child instanceof \DOMElement) {
                    $shapes[] = $child->nodeName;
                }
            }
            $lines[0] .= ' > ' . implode(' ', $shapes);
            return $lines;
        }
        foreach ($element->childNodes as $child) {
            if ($child instanceof \DOMElement) {
                $lines = array_merge($lines, $this->outline($child, $depth + 1));
            }
        }
        return $lines;
    }

    /**
     * The elements the body holds at the top level.
     *
     * @return \DOMElement[]
     */
    private function topLevel(\DOMXPath $xpath): array
    {
        $elements = [];
        foreach ($xpath->query('/html/body/*') as $element) {
            $elements[] = $element;
        }
        return $elements;
    }

    /**
     * Assert that markup closes every element it opens, in order, as a browser needs where an
     * element (a <template> above all) would otherwise swallow the rest of the page; HTML's void
     * elements and self-closed SVG shapes stand alone.
     */
    private function assertClosesEveryElement(string $html): void
    {
        $void = ['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'source', 'track', 'wbr'];
        preg_match_all('#<(/?)([a-zA-Z][a-zA-Z0-9-]*)\b[^>]*?(/?)>#', $html, $tags, PREG_SET_ORDER);
        $open = [];
        foreach ($tags as [$tag, $closing, $name, $selfClosing]) {
            $name = strtolower($name);
            if ($closing === '') {
                if ($selfClosing === '' && !in_array($name, $void, true)) {
                    $open[] = $name;
                }
                continue;
            }
            $this->assertSame($name, array_pop($open), 'Closes the element it opened last: ' . $tag);
        }
        $this->assertSame([], $open, 'Every element is closed');
    }
}
