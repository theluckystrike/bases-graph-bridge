import type {
	AuditReport,
	BrokenPropertyLink,
	OrphanedBridgeItem,
	UnbridgedNoteItem,
	VaultBaseSummary,
	VaultNoteSummary,
} from './types';

/** Adds a file path, its extensionless form (for .md/.base), and all partial suffix paths to the index. */
function indexPathVariants(index: Set<string>, rawPath: string): void {
	const clean = rawPath.replace(/^\/+/, '');
	if (!clean) return;
	const lower = clean.toLowerCase();
	index.add(lower);

	const noMdOrBase = lower.replace(/\.(?:md|base)$/i, '');
	if (noMdOrBase !== lower) {
		index.add(noMdOrBase);
	}

	const parts = lower.split('/');
	for (let i = 1; i < parts.length; i++) {
		const suffix = parts.slice(i).join('/');
		index.add(suffix);
		const suffixNoExt = suffix.replace(/\.(?:md|base)$/i, '');
		if (suffixNoExt !== suffix) {
			index.add(suffixNoExt);
		}
	}
}

/** Builds a case-insensitive lookup index matching Obsidian's path, partial-path, and basename resolution. */
function buildVaultResolutionSet(
	notes: readonly VaultNoteSummary[],
	bases: readonly VaultBaseSummary[],
	allVaultPaths: readonly string[] = [],
): Set<string> {
	const index = new Set<string>();
	for (const note of notes) {
		indexPathVariants(index, note.path);
		index.add(note.basename.toLowerCase());
	}
	for (const base of bases) {
		indexPathVariants(index, base.path);
		index.add(base.basename.toLowerCase());
	}
	for (const filePath of allVaultPaths) {
		indexPathVariants(index, filePath);
	}
	return index;
}

/** Audits vault notes and `.base` files for broken property links, unbridged notes, and orphaned bridges. */
export function runVaultAudit(
	notes: readonly VaultNoteSummary[],
	bases: readonly VaultBaseSummary[],
	allVaultPaths: readonly string[] = [],
): AuditReport {
	const resolvedSet = buildVaultResolutionSet(notes, bases, allVaultPaths);
	const basePathsLower = new Set(bases.map((b) => b.path.toLowerCase()));

	const brokenLinks: BrokenPropertyLink[] = [];
	const unbridgedNotes: UnbridgedNoteItem[] = [];
	const orphanedBridges: OrphanedBridgeItem[] = [];
	let totalPropertyLinks = 0;

	for (const note of notes) {
		totalPropertyLinks += note.propertyLinks.length;

		for (const link of note.propertyLinks) {
			const key = link.target.toLowerCase();
			if (!resolvedSet.has(key)) {
				brokenLinks.push({
					sourcePath: note.path,
					sourceKind: 'note',
					property: link.property,
					target: link.target,
					raw: link.raw,
				});
			}
		}

		if (note.propertyLinks.length > 0 && !note.hasBridgeBlock && note.bridgeKind !== 'base') {
			unbridgedNotes.push({
				path: note.path,
				linkCount: note.propertyLinks.length,
				targets: [...new Set(note.propertyLinks.map((l) => l.target))].sort((a, b) =>
					a.localeCompare(b),
				),
			});
		}

		if (note.hasBridgeBlock) {
			if (note.bridgeKind === 'base') {
				const sourceLower = (note.bridgeSource ?? '').toLowerCase();
				if (!sourceLower || !basePathsLower.has(sourceLower)) {
					orphanedBridges.push({
						path: note.path,
						kind: 'base',
						source: note.bridgeSource,
						reason: 'missing-base',
					});
				}
			} else if (note.bridgeKind === 'frontmatter' && note.propertyLinks.length === 0) {
				orphanedBridges.push({
					path: note.path,
					kind: 'frontmatter',
					reason: 'no-property-links',
				});
			}
		}
	}

	for (const base of bases) {
		for (const target of base.parsed.linkTargets) {
			const key = target.toLowerCase();
			if (!resolvedSet.has(key)) {
				brokenLinks.push({
					sourcePath: base.path,
					sourceKind: 'base',
					property: 'base-filter',
					target,
					raw: `[[${target}]]`,
				});
			}
		}
	}

	brokenLinks.sort((a, b) =>
		a.sourcePath.localeCompare(b.sourcePath) || a.target.localeCompare(b.target),
	);
	unbridgedNotes.sort((a, b) => a.path.localeCompare(b.path));
	orphanedBridges.sort((a, b) => a.path.localeCompare(b.path));

	return {
		brokenLinks,
		unbridgedNotes,
		orphanedBridges,
		totalNotesScanned: notes.length,
		totalBasesScanned: bases.length,
		totalPropertyLinks,
	};
}

/** Formats an AuditReport as a clean Markdown note. */
export function formatAuditMarkdown(report: AuditReport): string {
	const lines: string[] = [
		'# Bases Graph Bridge Audit Report',
		'',
		`- Notes scanned: ${report.totalNotesScanned}`,
		`- Bases scanned: ${report.totalBasesScanned}`,
		`- Property links found: ${report.totalPropertyLinks}`,
		`- Broken property or Base links: ${report.brokenLinks.length}`,
		`- Unbridged notes with property links: ${report.unbridgedNotes.length}`,
		`- Orphaned bridge blocks or notes: ${report.orphanedBridges.length}`,
		'',
		'## Broken property and Base links',
		'',
	];

	if (report.brokenLinks.length === 0) {
		lines.push('None.');
	} else {
		for (const item of report.brokenLinks) {
			lines.push(`- [[${item.sourcePath.replace(/\.md$/i, '')}]] (\`${item.property}\`) -> \`${item.target}\``);
		}
	}

	lines.push('', '## Unbridged notes with property links', '');
	if (report.unbridgedNotes.length === 0) {
		lines.push('None.');
	} else {
		for (const item of report.unbridgedNotes) {
			lines.push(`- [[${item.path.replace(/\.md$/i, '')}]] (${item.linkCount} links: ${item.targets.join(', ')})`);
		}
	}

	lines.push('', '## Orphaned bridges', '');
	if (report.orphanedBridges.length === 0) {
		lines.push('None.');
	} else {
		for (const item of report.orphanedBridges) {
			const detail =
				item.reason === 'missing-base'
					? `missing source Base \`${item.source ?? 'unknown'}\``
					: 'no remaining frontmatter property links';
			lines.push(`- [[${item.path.replace(/\.md$/i, '')}]] (${detail})`);
		}
	}

	lines.push('');
	return lines.join('\n');
}
