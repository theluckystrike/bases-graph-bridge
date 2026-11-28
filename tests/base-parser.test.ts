import { describe, expect, it } from 'vitest';
import { collectBaseBridgeTargets, evaluateBaseMatches, parseBaseFile } from '../src/base-parser';
import type { VaultNoteSummary } from '../src/types';

describe('base file parser and matcher', () => {
	const sampleBase = [
		'filters:',
		'  and:',
		'    - file.inFolder("Projects")',
		'    - file.hasTag("active")',
		'    - status == "in-progress"',
		'views:',
		'  - type: table',
		'    name: Active projects',
		'    filters:',
		'      - file.hasLink("[[Q4 Roadmap]]")',
		'  - type: cards',
		'    name: Gallery',
	].join('\n');

	it('extracts link targets, folder filters, tag filters, property filters, and view names', () => {
		const parsed = parseBaseFile(sampleBase);
		expect(parsed.folderFilters).toEqual(['Projects']);
		expect(parsed.tagFilters).toEqual(['active']);
		expect(parsed.propertyFilters).toEqual([{ key: 'status', value: 'in-progress' }]);
		expect(parsed.linkTargets).toEqual(['Q4 Roadmap']);
		expect(parsed.viewNames).toEqual(['Active projects', 'Gallery']);
	});

	it('evaluates matching vault notes and builds deterministic bridge targets', () => {
		const parsed = parseBaseFile(sampleBase);
		const notes: VaultNoteSummary[] = [
			{
				path: 'Projects/API.md',
				basename: 'API',
				folder: 'Projects',
				tags: ['#active', '#backend'],
				frontmatter: { status: 'in-progress' },
				propertyLinks: [{ property: 'parent', raw: '[[Q4 Roadmap]]', target: 'Q4 Roadmap', kind: 'wikilink' }],
				hasBridgeBlock: false,
			},
			{
				path: 'Projects/Archived.md',
				basename: 'Archived',
				folder: 'Projects',
				tags: ['#active'],
				frontmatter: { status: 'done' },
				propertyLinks: [],
				hasBridgeBlock: false,
			},
			{
				path: 'Notes/Random.md',
				basename: 'Random',
				folder: 'Notes',
				tags: ['#active'],
				frontmatter: { status: 'in-progress' },
				propertyLinks: [],
				hasBridgeBlock: false,
			},
			{
				path: 'Projects/Projects Bridge.md',
				basename: 'Projects Bridge',
				folder: 'Projects',
				tags: ['#active'],
				frontmatter: { status: 'in-progress' },
				propertyLinks: [],
				hasBridgeBlock: true,
				bridgeKind: 'base',
				bridgeSource: 'Projects/Projects.base',
			},
		];

		const matched = evaluateBaseMatches(parsed, notes);
		expect(matched).toEqual(['Projects/API.md']);

		const targets = collectBaseBridgeTargets(parsed, matched);
		expect(targets).toEqual(['Projects/API', 'Q4 Roadmap']);
	});

	it('enforces file.hasLink alongside folder filters and checks bodyLinks', () => {
		const parsed = parseBaseFile(
			[
				'filters:',
				'  and:',
				'    - file.inFolder("Projects")',
				'    - file.hasLink("[[Q4 Roadmap]]")',
			].join('\n'),
		);

		const notes: VaultNoteSummary[] = [
			{
				path: 'Projects/BodyLinked.md',
				basename: 'BodyLinked',
				folder: 'Projects',
				tags: [],
				frontmatter: {},
				propertyLinks: [],
				bodyLinks: ['Q4 Roadmap'],
				hasBridgeBlock: false,
			},
			{
				path: 'Projects/Unrelated.md',
				basename: 'Unrelated',
				folder: 'Projects',
				tags: [],
				frontmatter: {},
				propertyLinks: [],
				bodyLinks: [],
				hasBridgeBlock: false,
			},
		];

		expect(evaluateBaseMatches(parsed, notes)).toEqual(['Projects/BodyLinked.md']);
	});

	it('parses YAML-quoted expressions, multi-view unions, or blocks, and negated filters', () => {
		const multiViewBase = [
			'filters:',
			'  and:',
			'    - \'file.inFolder("Projects")\'',
			'    - \'!file.hasTag("archived")\'',
			'views:',
			'  - type: table',
			'    name: Active',
			'    filters:',
			'      - \'status == "active"\'',
			'  - type: table',
			'    name: Done',
			'    filters:',
			'      or:',
			'        - \'status == "done"\'',
			'        - \'status == "shipped"\'',
		].join('\n');

		const parsed = parseBaseFile(multiViewBase);
		expect(parsed.viewNames).toEqual(['Active', 'Done']);
		expect(parsed.propertyFilters).toEqual([
			{ key: 'status', value: 'active' },
			{ key: 'status', value: 'done' },
			{ key: 'status', value: 'shipped' },
		]);

		const notes: VaultNoteSummary[] = [
			{
				path: 'Projects/A.md',
				basename: 'A',
				folder: 'Projects',
				tags: ['#live'],
				frontmatter: { status: 'active' },
				propertyLinks: [],
				hasBridgeBlock: false,
			},
			{
				path: 'Projects/B.md',
				basename: 'B',
				folder: 'Projects',
				tags: [],
				frontmatter: { status: 'shipped' },
				propertyLinks: [],
				hasBridgeBlock: false,
			},
			{
				path: 'Projects/Archived.md',
				basename: 'Archived',
				folder: 'Projects',
				tags: ['#archived'],
				frontmatter: { status: 'active' },
				propertyLinks: [],
				hasBridgeBlock: false,
			},
			{
				path: 'Projects/Draft.md',
				basename: 'Draft',
				folder: 'Projects',
				tags: [],
				frontmatter: { status: 'draft' },
				propertyLinks: [],
				hasBridgeBlock: false,
			},
		];

		expect(evaluateBaseMatches(parsed, notes)).toEqual(['Projects/A.md', 'Projects/B.md']);
	});

	it('handles nested - or: / - not: groups, unquoted boolean/number values, and avoids self-matching hub notes', () => {
		const nestedBase = [
			'filters:',
			'  and:',
			'    - file.inFolder("Projects")',
			'    - done == false',
			'    - or:',
			'        - file.hasTag("active")',
			'        - priority == 1',
			'    - not:',
			'        - file.hasLink("[[Excluded Hub]]")',
		].join('\n');

		const parsed = parseBaseFile(nestedBase);
		expect(parsed.linkTargets).toEqual([]);

		const notes: VaultNoteSummary[] = [
			{
				path: 'Projects/Alpha.md',
				basename: 'Alpha',
				folder: 'Projects',
				tags: ['#active'],
				frontmatter: { done: false, priority: 3 },
				propertyLinks: [],
				hasBridgeBlock: false,
			},
			{
				path: 'Projects/Beta.md',
				basename: 'Beta',
				folder: 'Projects',
				tags: [],
				frontmatter: { done: false, priority: 1 },
				propertyLinks: [],
				hasBridgeBlock: false,
			},
			{
				path: 'Projects/Completed.md',
				basename: 'Completed',
				folder: 'Projects',
				tags: ['#active'],
				frontmatter: { done: true, priority: 1 },
				propertyLinks: [],
				hasBridgeBlock: false,
			},
			{
				path: 'Projects/Excluded.md',
				basename: 'Excluded',
				folder: 'Projects',
				tags: ['#active'],
				frontmatter: { done: false, priority: 1 },
				propertyLinks: [{ property: 'parent', raw: '[[Excluded Hub]]', target: 'Excluded Hub', kind: 'wikilink' }],
				hasBridgeBlock: false,
			},
		];

		expect(evaluateBaseMatches(parsed, notes)).toEqual(['Projects/Alpha.md', 'Projects/Beta.md']);

		// Hub note itself should not self-match file.hasLink and should not produce duplicate bridge targets
		const hubBase = parseBaseFile('filters:\n  and:\n    - file.inFolder("Projects")\n    - file.hasLink("[[Q4 Roadmap]]")\n');
		const hubNotes: VaultNoteSummary[] = [
			{
				path: 'Projects/Q4 Roadmap.md',
				basename: 'Q4 Roadmap',
				folder: 'Projects',
				tags: [],
				frontmatter: {},
				propertyLinks: [],
				hasBridgeBlock: false,
			},
			{
				path: 'Projects/Child.md',
				basename: 'Child',
				folder: 'Projects',
				tags: [],
				frontmatter: {},
				propertyLinks: [{ property: 'parent', raw: '[[Q4 Roadmap]]', target: 'Q4 Roadmap', kind: 'wikilink' }],
				hasBridgeBlock: false,
			},
		];
		const matchedHub = evaluateBaseMatches(hubBase, hubNotes);
		expect(matchedHub).toEqual(['Projects/Child.md']);
		expect(collectBaseBridgeTargets(hubBase, matchedHub)).toEqual(['Projects/Child', 'Q4 Roadmap']);
	});

	it('preserves all top-level matches when a multi-view Base includes an unfiltered view', () => {
		const mixedViewsBase = [
			'filters:',
			'  and:',
			'    - file.inFolder("Projects")',
			'views:',
			'  - type: table',
			'    name: All projects',
			'  - type: table',
			'    name: Active only',
			'    filters:',
			'      - status == "active"',
		].join('\n');

		const parsed = parseBaseFile(mixedViewsBase);
		expect(parsed.hasUnfilteredView).toBe(true);

		const notes: VaultNoteSummary[] = [
			{
				path: 'Projects/Active.md',
				basename: 'Active',
				folder: 'Projects',
				tags: [],
				frontmatter: { status: 'active' },
				propertyLinks: [],
				hasBridgeBlock: false,
			},
			{
				path: 'Projects/Backlog.md',
				basename: 'Backlog',
				folder: 'Projects',
				tags: [],
				frontmatter: { status: 'backlog' },
				propertyLinks: [],
				hasBridgeBlock: false,
			},
		];

		expect(evaluateBaseMatches(parsed, notes)).toEqual([
			'Projects/Active.md',
			'Projects/Backlog.md',
		]);
	});

	it('evaluates nested and: groups inside outer or: and not: blocks accurately', () => {
		const orOfAndsBase = [
			'filters:',
			'  or:',
			'    - and:',
			'        - file.inFolder("Projects")',
			'        - status == "active"',
			'    - and:',
			'        - file.inFolder("Areas")',
			'        - status == "pinned"',
		].join('\n');

		const parsedOr = parseBaseFile(orOfAndsBase);
		const notes: VaultNoteSummary[] = [
			{
				path: 'Projects/P1.md',
				basename: 'P1',
				folder: 'Projects',
				tags: [],
				frontmatter: { status: 'active' },
				propertyLinks: [],
				hasBridgeBlock: false,
			},
			{
				path: 'Projects/P2.md',
				basename: 'P2',
				folder: 'Projects',
				tags: [],
				frontmatter: { status: 'done' },
				propertyLinks: [],
				hasBridgeBlock: false,
			},
			{
				path: 'Areas/A1.md',
				basename: 'A1',
				folder: 'Areas',
				tags: [],
				frontmatter: { status: 'pinned' },
				propertyLinks: [],
				hasBridgeBlock: false,
			},
		];
		expect(evaluateBaseMatches(parsedOr, notes)).toEqual(['Areas/A1.md', 'Projects/P1.md']);

		const notOfAndBase = [
			'filters:',
			'  not:',
			'    - and:',
			'        - file.inFolder("Projects")',
			'        - status == "done"',
		].join('\n');
		const parsedNot = parseBaseFile(notOfAndBase);
		expect(evaluateBaseMatches(parsedNot, notes)).toEqual(['Areas/A1.md', 'Projects/P1.md']);
	});
});
