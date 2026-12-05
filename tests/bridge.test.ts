import { describe, expect, it } from 'vitest';
import {
	buildBaseBridgeNotePath,
	buildNewBaseBridgeNote,
	findBridgeMarker,
	removeBridgeBlock,
	renderBridgeBlock,
	upsertBridgeBlock,
} from '../src/bridge';

describe('managed bridge block generation, idempotency, CRLF, and safe rollback', () => {
	it('inserts a collapsible callout bridge block and is idempotent on repeat runs', () => {
		const original = '---\nparent: "[[Roadmap]]"\n---\n# API\n\nUser notes here.\n';
		const entries = [
			{ target: 'Roadmap', property: 'parent' },
			{ target: 'Auth', property: 'related' },
		];
		const opts = {
			kind: 'frontmatter' as const,
			style: 'callout' as const,
			calloutTitle: 'Bases Graph Bridge',
			includePropertyLabels: true,
		};

		const first = upsertBridgeBlock(original, entries, opts);
		expect(first.changed).toBe(true);
		expect(first.action).toBe('inserted');
		expect(first.content).toContain('> [!note]- Bases Graph Bridge (2 links)');
		expect(first.content).toContain('> - [[Auth]] (related)');
		expect(first.content).toContain('> - [[Roadmap]] (parent)');
		expect(first.content).toContain('User notes here.');

		const second = upsertBridgeBlock(first.content, entries, opts);
		expect(second.changed).toBe(false);
		expect(second.action).toBe('unchanged');
		expect(second.content).toBe(first.content);
	});

	it('updates in place while preserving text above and below the managed markers', () => {
		const initial = [
			'# Overview',
			'',
			'<!-- bases-graph-bridge:start kind="base" source="Projects.base" -->',
			'> [!note]- Bases Graph Bridge (1 link)',
			'> - [[Old]]',
			'<!-- bases-graph-bridge:end -->',
			'',
			'Footer commentary stays untouched.',
		].join('\n');

		const updated = upsertBridgeBlock(
			initial,
			[{ target: 'NewA' }, { target: 'NewB' }],
			{ kind: 'base', source: 'Projects.base', style: 'compact' },
		);
		expect(updated.changed).toBe(true);
		expect(updated.action).toBe('updated');
		expect(updated.content).toContain('# Overview');
		expect(updated.content).toContain('[[NewA]] · [[NewB]]');
		expect(updated.content).toContain('Footer commentary stays untouched.');
		expect(updated.content).not.toContain('[[Old]]');
	});

	it('preserves CRLF line endings across insert, update, and removal', () => {
		const crlfNote = '---\r\nparent: "[[Alpha]]"\r\n---\r\n# Note\r\n\r\nBody line.\r\n';
		const inserted = upsertBridgeBlock(
			crlfNote,
			[{ target: 'Alpha', property: 'parent' }],
			{ kind: 'frontmatter', style: 'callout', includePropertyLabels: false },
		);
		expect(inserted.lineEnding).toBe('\r\n');
		expect(inserted.content).not.toMatch(/(?<!\r)\n/);

		const removed = removeBridgeBlock(inserted.content);
		expect(removed.removed).toBe(true);
		expect(removed.hadUserContent).toBe(true);
		expect(removed.lineEnding).toBe('\r\n');
		expect(removed.content).not.toMatch(/(?<!\r)\n/);
		expect(removed.content).toBe('---\r\nparent: "[[Alpha]]"\r\n---\r\n# Note\r\n\r\nBody line.\r\n');
	});

	it('distinguishes bridge-only companion notes from notes with user content on cleanup', () => {
		const bridgeOnly = buildNewBaseBridgeNote('Projects.base', [{ target: 'API' }], {
			style: 'callout',
		});
		const marker = findBridgeMarker(bridgeOnly);
		expect(marker?.kind).toBe('base');
		expect(marker?.source).toBe('Projects.base');

		const cleaned = removeBridgeBlock(bridgeOnly);
		expect(cleaned.removed).toBe(true);
		expect(cleaned.hadUserContent).toBe(false);
		expect(cleaned.content).toBe('');

		const withUserNote = `${bridgeOnly}\nMy custom summary.\n`;
		const cleanedWithUser = removeBridgeBlock(withUserNote);
		expect(cleanedWithUser.removed).toBe(true);
		expect(cleanedWithUser.hadUserContent).toBe(true);
		expect(cleanedWithUser.content.trim()).toBe('My custom summary.');
	});

	it('builds deterministic companion bridge paths without folder collisions', () => {
		expect(buildBaseBridgeNotePath('Projects/Active.base', '', ' Bridge')).toBe(
			'Projects/Active Bridge.md',
		);
		expect(buildBaseBridgeNotePath('Projects/Active.base', 'Graph Bridges', ' Bridge')).toBe(
			'Graph Bridges/Projects/Active Bridge.md',
		);
		expect(buildBaseBridgeNotePath('Personal/Active.base', 'Graph Bridges', ' Bridge')).toBe(
			'Graph Bridges/Personal/Active Bridge.md',
		);
		expect(buildBaseBridgeNotePath('Root.base', 'Graph Bridges', ' Bridge')).toBe(
			'Graph Bridges/Root Bridge.md',
		);
	});

	it('renders empty link states cleanly', () => {
		const block = renderBridgeBlock([], { kind: 'base', source: 'Empty.base', style: 'callout' });
		expect(block).toContain('(0 links)');
		expect(block).toContain('_No property or Base links found._');
	});

	it('ignores bridge markers inside fenced code blocks and normalizes Windows paths', () => {
		const doc = [
			'# Bridge Docs',
			'',
			'```markdown',
			'<!-- bases-graph-bridge:start kind="frontmatter" -->',
			'> [!note]- Example',
			'<!-- bases-graph-bridge:end -->',
			'```',
			'',
			'Real note body.',
		].join('\n');

		expect(findBridgeMarker(doc)).toBeNull();
		const res = upsertBridgeBlock(doc, [{ target: './Folder\\Subnote.md', property: 'ref' }], {
			kind: 'frontmatter',
			style: 'callout',
			calloutTitle: 'Links\nOverview',
			includePropertyLabels: true,
		});
		expect(res.action).toBe('inserted');
		expect(res.content).toContain('> [!note]- Links Overview (1 link)');
		expect(res.content).toContain('> - [[Folder/Subnote]] (ref)');
		expect(res.content).toContain('> [!note]- Example');
	});
});
