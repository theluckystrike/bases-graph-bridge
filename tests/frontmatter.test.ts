import { describe, expect, it } from 'vitest';
import {
	detectLineEnding,
	extractFrontmatterLinks,
	extractFrontmatterRaw,
	extractPropertyLinksFromObject,
	filterPropertyLinks,
	normalizeLinkTarget,
	parsePropertyNameList,
} from '../src/frontmatter';

describe('frontmatter link extraction', () => {
	it('extracts wikilinks, aliases, headings, embeds, and internal Markdown links from YAML', () => {
		const md = [
			'---',
			'parent: "[[Q4 Roadmap]]"',
			'related:',
			'  - "[[Auth Service|Auth]]"',
			'  - "[[Design Doc#Architecture]]"',
			'  - "![[Diagram]]"',
			'inline_list: ["[[Note A]]", "[Spec](Specs/API%20Spec.md)"]',
			'external: "[Web](https://example.com)"',
			'meta:',
			'  owner: "[[People/Alice]]"',
			'---',
			'# Body',
			'[[Body Link Should Be Ignored]]',
		].join('\n');

		const links = extractFrontmatterLinks(md);
		expect(links.map((l) => ({ p: l.property, t: l.target, k: l.kind }))).toEqual([
			{ p: 'parent', t: 'Q4 Roadmap', k: 'wikilink' },
			{ p: 'related', t: 'Auth Service', k: 'wikilink' },
			{ p: 'related', t: 'Design Doc', k: 'wikilink' },
			{ p: 'related', t: 'Diagram', k: 'embed' },
			{ p: 'inline_list', t: 'Note A', k: 'wikilink' },
			{ p: 'inline_list', t: 'Specs/API Spec', k: 'markdown' },
			{ p: 'meta.owner', t: 'People/Alice', k: 'wikilink' },
		]);

		const aliasLink = links.find((l) => l.target === 'Auth Service');
		expect(aliasLink?.alias).toBe('Auth');

		const headingLink = links.find((l) => l.target === 'Design Doc');
		expect(headingLink?.subpath).toBe('#Architecture');
	});

	it('handles CRLF frontmatter, UTF-8 BOM, and ... closing delimiters', () => {
		const md = '\uFEFF---\r\nproject: "[[Apollo]]"\r\n...\r\n# Heading\r\n';
		const fm = extractFrontmatterRaw(md);
		expect(fm?.lineEnding).toBe('\r\n');
		expect(detectLineEnding(md)).toBe('\r\n');
		const links = extractFrontmatterLinks(md);
		expect(links).toHaveLength(1);
		expect(links[0]?.target).toBe('Apollo');
	});

	it('normalizes link targets cleanly', () => {
		expect(normalizeLinkTarget('Folder/Note.md#Section|Display')).toEqual({
			target: 'Folder/Note',
			subpath: '#Section',
			alias: 'Display',
		});
		expect(normalizeLinkTarget('./My%20Note.md')).toEqual({
			target: 'My Note',
			subpath: undefined,
			alias: undefined,
		});
	});

	it('extracts links from parsed frontmatter objects and skips position metadata', () => {
		const links = extractPropertyLinksFromObject({
			parent: '[[Root]]',
			related: ['[[One]]', '[[Two|2]]'],
			nested: { lead: '[[Alice]]' },
			position: { start: { line: 0 } },
		});
		expect(links.map((l) => `${l.property}:${l.target}`)).toEqual([
			'parent:Root',
			'related:One',
			'related:Two',
			'nested.lead:Alice',
		]);
	});

	it('applies allowlist and blocklist filtering case-insensitively including root keys', () => {
		const md = [
			'---',
			'Parent: "[[Roadmap]]"',
			'template: "[[Project Template]]"',
			'meta:',
			'  related: "[[Sibling]]"',
			'---',
		].join('\n');
		const links = extractFrontmatterLinks(md);

		const allow = filterPropertyLinks(links, {
			mode: 'allowlist',
			allowlist: parsePropertyNameList('parent, meta'),
			blocklist: [],
		});
		expect(allow.map((l) => l.target)).toEqual(['Roadmap', 'Sibling']);

		const block = filterPropertyLinks(links, {
			mode: 'blocklist',
			allowlist: [],
			blocklist: parsePropertyNameList('template\nmeta.related'),
		});
		expect(block.map((l) => l.target)).toEqual(['Roadmap']);
	});

	it('extracts links from unquoted YAML property names containing spaces', () => {
		const md = [
			'---',
			'Parent Note: "[[Q4 Roadmap]]"',
			'Related Notes:',
			'  - "[[Auth Service]]"',
			'  - "[[Billing]]"',
			'---',
			'# Body',
		].join('\n');
		const links = extractFrontmatterLinks(md);
		expect(links.map((l) => `${l.property}:${l.target}`)).toEqual([
			'Parent Note:Q4 Roadmap',
			'Related Notes:Auth Service',
			'Related Notes:Billing',
		]);

		const filtered = filterPropertyLinks(links, {
			mode: 'allowlist',
			allowlist: parsePropertyNameList('related notes'),
			blocklist: [],
		});
		expect(filtered.map((l) => l.target)).toEqual(['Auth Service', 'Billing']);
	});

	it('normalizes Windows backslashes and strips optional Markdown link titles', () => {
		const md = [
			'---',
			'doc: "[API Spec](Specs\\\\API%20Spec.md \\"v2 spec\\")"',
			'---',
		].join('\n');
		const links = extractFrontmatterLinks(md);
		expect(links).toHaveLength(1);
		expect(links[0]?.target).toBe('Specs/API Spec');
	});
});
