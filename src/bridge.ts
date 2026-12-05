import { detectLineEnding } from './frontmatter';
import type {
	BridgeBlockOptions,
	BridgeLinkEntry,
	BridgeMarkerInfo,
	BridgeRemoveResult,
	BridgeUpdateResult,
} from './types';

export const MARKER_START_PREFIX = '<!-- bases-graph-bridge:start';
export const MARKER_END = '<!-- bases-graph-bridge:end -->';

function escapeAttr(value: string): string {
	return value.replace(/"/g, '&quot;');
}

function unescapeAttr(value: string): string {
	return value.replace(/&quot;/g, '"');
}

/** Builds the deterministic opening HTML marker for a managed bridge block. */
export function buildStartMarker(kind: 'base' | 'frontmatter', source?: string): string {
	if (source) {
		return `${MARKER_START_PREFIX} kind="${kind}" source="${escapeAttr(source)}" -->`;
	}
	return `${MARKER_START_PREFIX} kind="${kind}" -->`;
}

/** Computes index ranges of fenced code blocks (``` or ~~~) so bridge markers inside docs are ignored. */
function getFencedCodeRanges(content: string): Array<[number, number]> {
	const ranges: Array<[number, number]> = [];
	const fenceLineRegex = /^[ \t]*(`{3,}|~{3,})/gm;
	let openFenceChar = '';
	let openFenceLen = 0;
	let openStart = -1;
	let match: RegExpExecArray | null;

	while ((match = fenceLineRegex.exec(content)) !== null) {
		const token = match[1] ?? '';
		const ch = token[0] ?? '';
		if (openStart === -1) {
			openFenceChar = ch;
			openFenceLen = token.length;
			openStart = match.index;
		} else if (ch === openFenceChar && token.length >= openFenceLen) {
			const lineEnd = content.indexOf('\n', match.index);
			const closeEnd = lineEnd === -1 ? content.length : lineEnd + 1;
			ranges.push([openStart, closeEnd]);
			openStart = -1;
			openFenceChar = '';
			openFenceLen = 0;
		}
	}
	if (openStart !== -1) {
		ranges.push([openStart, content.length]);
	}
	return ranges;
}

/** Finds an existing managed bridge block in a Markdown note, if present (ignoring fenced code blocks). */
export function findBridgeMarker(content: string): BridgeMarkerInfo | null {
	const fencedRanges = getFencedCodeRanges(content);
	const isInsideFence = (idx: number): boolean =>
		fencedRanges.some(([start, end]) => idx >= start && idx < end);

	const startRegex =
		/<!-- bases-graph-bridge:start\s+kind="(base|frontmatter)"(?:\s+source="([^"]*)")?\s*-->/g;
	let startMatch: RegExpExecArray | null;
	while ((startMatch = startRegex.exec(content)) !== null) {
		const startIndex = startMatch.index;
		if (isInsideFence(startIndex)) continue;
		const endIdx = content.indexOf(MARKER_END, startIndex + startMatch[0].length);
		if (endIdx === -1) return null;

		const endIndex = endIdx + MARKER_END.length;
		return {
			kind: startMatch[1] === 'base' ? 'base' : 'frontmatter',
			source: startMatch[2] ? unescapeAttr(startMatch[2]) : undefined,
			startIndex,
			endIndex,
			rawBlock: content.slice(startIndex, endIndex),
		};
	}
	return null;
}

/** Deduplicates and deterministically sorts bridge link entries. */
export function normalizeBridgeEntries(entries: readonly BridgeLinkEntry[]): BridgeLinkEntry[] {
	const byTarget = new Map<string, BridgeLinkEntry>();
	for (const entry of entries) {
		const cleanTarget = entry.target
			.trim()
			.replace(/\\/g, '/')
			.replace(/^\.\//, '')
			.replace(/^\/+/, '')
			.replace(/\.md$/i, '')
			.trim();
		if (!cleanTarget) continue;
		const key = cleanTarget.toLowerCase();
		const existing = byTarget.get(key);
		if (!existing) {
			byTarget.set(key, { target: cleanTarget, property: entry.property });
		} else if (!existing.property && entry.property) {
			byTarget.set(key, { target: existing.target, property: entry.property });
		}
	}
	return [...byTarget.values()].sort((a, b) => a.target.localeCompare(b.target));
}

/** Renders a deterministic managed bridge block containing real Obsidian wikilinks. */
export function renderBridgeBlock(
	entries: readonly BridgeLinkEntry[],
	options: BridgeBlockOptions,
	lineEnding: '\n' | '\r\n' = '\n',
): string {
	const normalized = normalizeBridgeEntries(entries);
	const startMarker = buildStartMarker(options.kind, options.source);
	const title =
		options.calloutTitle?.replace(/[\r\n]+/g, ' ').trim() || 'Bases Graph Bridge';
	const countLabel = normalized.length === 1 ? '1 link' : `${normalized.length} links`;
	const lines: string[] = [startMarker];

	if (options.style === 'callout') {
		lines.push(`> [!note]- ${title} (${countLabel})`);
		if (normalized.length === 0) {
			lines.push('> _No property or Base links found._');
		} else {
			for (const entry of normalized) {
				const propSuffix =
					options.includePropertyLabels && entry.property ? ` (${entry.property})` : '';
				lines.push(`> - [[${entry.target}]]${propSuffix}`);
			}
		}
	} else {
		if (normalized.length === 0) {
			lines.push('_No property or Base links found._');
		} else {
			const chips = normalized.map((entry) => {
				const propSuffix =
					options.includePropertyLabels && entry.property ? ` (${entry.property})` : '';
				return `[[${entry.target}]]${propSuffix}`;
			});
			lines.push(chips.join(' · '));
		}
	}

	lines.push(MARKER_END);
	return lines.join(lineEnding);
}

/**
 * Idempotently inserts or updates a managed bridge block in a Markdown note.
 * Preserves existing CRLF or LF line endings and all user content outside the markers.
 */
export function upsertBridgeBlock(
	content: string,
	entries: readonly BridgeLinkEntry[],
	options: BridgeBlockOptions,
): BridgeUpdateResult {
	const lineEnding = detectLineEnding(content);
	const normalized = normalizeBridgeEntries(entries);
	const block = renderBridgeBlock(normalized, options, lineEnding);
	const existing = findBridgeMarker(content);

	if (existing) {
		if (existing.rawBlock === block) {
			return {
				content,
				changed: false,
				action: 'unchanged',
				linkCount: normalized.length,
				lineEnding,
			};
		}
		const updated =
			content.slice(0, existing.startIndex) + block + content.slice(existing.endIndex);
		return {
			content: updated,
			changed: true,
			action: 'updated',
			linkCount: normalized.length,
			lineEnding,
		};
	}

	const trimmedEnd = content.replace(/(?:\r?\n)+$/, '');
	const nextContent =
		trimmedEnd.length === 0
			? `${block}${lineEnding}`
			: `${trimmedEnd}${lineEnding}${lineEnding}${block}${lineEnding}`;

	return {
		content: nextContent,
		changed: true,
		action: 'inserted',
		linkCount: normalized.length,
		lineEnding,
	};
}

/**
 * Removes the managed bridge block from a Markdown note cleanly.
 * Preserves CRLF/LF line endings and reports whether user content remains outside the block.
 */
export function removeBridgeBlock(content: string): BridgeRemoveResult {
	const lineEnding = detectLineEnding(content);
	const existing = findBridgeMarker(content);
	if (!existing) {
		return {
			content,
			removed: false,
			hadUserContent: content.trim().length > 0,
			lineEnding,
		};
	}

	const before = content.slice(0, existing.startIndex);
	const after = content.slice(existing.endIndex);

	const beforeTrimmed = before.replace(/(?:\r?\n)+$/, '');
	const afterTrimmed = after.replace(/^(?:\r?\n)+/, '');

	let nextContent = '';
	if (beforeTrimmed.length > 0 && afterTrimmed.length > 0) {
		nextContent = `${beforeTrimmed}${lineEnding}${lineEnding}${afterTrimmed}`;
	} else if (beforeTrimmed.length > 0) {
		nextContent = `${beforeTrimmed}${lineEnding}`;
	} else if (afterTrimmed.length > 0) {
		nextContent = afterTrimmed;
	}

	// Check if remaining content is only an auto-generated title header or real user content
	const hadUserContent = nextContent.trim().length > 0;

	return {
		content: nextContent,
		removed: true,
		hadUserContent,
		lineEnding,
	};
}

/** Computes the companion Markdown bridge note path for a `.base` file. */
export function buildBaseBridgeNotePath(
	basePath: string,
	bridgeFolder: string,
	bridgeSuffix: string,
): string {
	const cleanPath = basePath.replace(/^\/+/, '');
	const lastSlash = cleanPath.lastIndexOf('/');
	const sourceFolder = lastSlash === -1 ? '' : cleanPath.slice(0, lastSlash);
	const filename = lastSlash === -1 ? cleanPath : cleanPath.slice(lastSlash + 1);
	const baseName = filename.replace(/\.base$/i, '');
	const safeSuffix = bridgeSuffix.replace(/[/\\:*?"<>|]/g, '').trimEnd();
	const targetName = `${baseName}${safeSuffix}.md`;

	const cleanFolder = bridgeFolder.trim().replace(/^\/+|\/+$/g, '');
	if (cleanFolder.length > 0) {
		return sourceFolder.length > 0
			? `${cleanFolder}/${sourceFolder}/${targetName}`
			: `${cleanFolder}/${targetName}`;
	}
	return sourceFolder.length > 0 ? `${sourceFolder}/${targetName}` : targetName;
}

/** Creates initial content for a new companion `.base` bridge note. */
export function buildNewBaseBridgeNote(
	basePath: string,
	entries: readonly BridgeLinkEntry[],
	options: Omit<BridgeBlockOptions, 'kind' | 'source'>,
): string {
	const block = renderBridgeBlock(
		entries,
		{
			...options,
			kind: 'base',
			source: basePath,
		},
		'\n',
	);
	return `${block}\n`;
}
