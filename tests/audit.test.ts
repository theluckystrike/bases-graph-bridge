import { describe, expect, it } from 'vitest';
import { formatAuditMarkdown, runVaultAudit } from '../src/audit';
import { parseBaseFile } from '../src/base-parser';
import type { VaultBaseSummary, VaultNoteSummary } from '../src/types';

describe('vault audit report', () => {
	it('detects broken property links, unbridged notes, and orphaned bridges', () => {
		const notes: VaultNoteSummary[] = [
			{
				path: 'Projects/API.md',
				basename: 'API',
				folder: 'Projects',
				tags: [],
				frontmatter: {},
				propertyLinks: [
					{ property: 'parent', raw: '[[Roadmap]]', target: 'Roadmap', kind: 'wikilink' },
					{ property: 'spec', raw: '[[Missing Spec]]', target: 'Missing Spec', kind: 'wikilink' },
				],
				hasBridgeBlock: false,
			},
			{
				path: 'Roadmap.md',
				basename: 'Roadmap',
				folder: '',
				tags: [],
				frontmatter: {},
				propertyLinks: [],
				hasBridgeBlock: true,
				bridgeKind: 'frontmatter',
			},
			{
				path: 'Projects/Old Bridge.md',
				basename: 'Old Bridge',
				folder: 'Projects',
				tags: [],
				frontmatter: {},
				propertyLinks: [],
				hasBridgeBlock: true,
				bridgeKind: 'base',
				bridgeSource: 'Projects/Deleted.base',
			},
		];

		const bases: VaultBaseSummary[] = [
			{
				path: 'Projects/Active.base',
				basename: 'Active',
				parsed: parseBaseFile('filters:\n  - file.hasLink("[[Ghost Target]]")\n'),
				matchedNotePaths: [],
			},
		];

		const report = runVaultAudit(notes, bases);
		expect(report.brokenLinks).toHaveLength(2);
		expect(report.brokenLinks.map((b) => b.target)).toEqual(['Ghost Target', 'Missing Spec']);
		expect(report.unbridgedNotes.map((u) => u.path)).toEqual(['Projects/API.md']);
		expect(report.orphanedBridges).toHaveLength(2);
		expect(report.orphanedBridges.map((o) => o.reason).sort()).toEqual([
			'missing-base',
			'no-property-links',
		]);

		const md = formatAuditMarkdown(report);
		expect(md).toContain('# Bases Graph Bridge Audit Report');
		expect(md).toContain('Missing Spec');
		expect(md).toContain('Ghost Target');
	});

	it('resolves attachments and partial suffix paths without false-positive broken links', () => {
		const notes: VaultNoteSummary[] = [
			{
				path: 'Projects/API.md',
				basename: 'API',
				folder: 'Projects',
				tags: [],
				frontmatter: {},
				propertyLinks: [
					{ property: 'cover', raw: '![[cover.png]]', target: 'cover.png', kind: 'embed' },
					{ property: 'spec', raw: '[[Sub/Design]]', target: 'Sub/Design', kind: 'wikilink' },
				],
				hasBridgeBlock: true,
				bridgeKind: 'frontmatter',
			},
			{
				path: 'Root/Sub/Design.md',
				basename: 'Design',
				folder: 'Root/Sub',
				tags: [],
				frontmatter: {},
				propertyLinks: [],
				hasBridgeBlock: false,
			},
		];

		const report = runVaultAudit(notes, [], ['Assets/cover.png', 'Root/Sub/Design.md', 'Projects/API.md']);
		expect(report.brokenLinks).toHaveLength(0);
	});
});
