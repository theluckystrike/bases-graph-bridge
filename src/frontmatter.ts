import type { PropertyFilterConfig, PropertyLink } from './types';

export interface FrontmatterExtraction {
	rawYaml: string;
	bodyStartIndex: number;
	lineEnding: '\n' | '\r\n';
}

/** Detects whether a document predominantly uses CRLF or LF line endings. */
export function detectLineEnding(text: string): '\n' | '\r\n' {
	const crlfIdx = text.indexOf('\r\n');
	if (crlfIdx === -1) return '\n';
	const lfIdx = text.indexOf('\n');
	return lfIdx === crlfIdx + 1 ? '\r\n' : '\n';
}

/** Extracts the raw YAML frontmatter block from a Markdown document, if present. */
export function extractFrontmatterRaw(markdown: string): FrontmatterExtraction | null {
	const lineEnding = detectLineEnding(markdown);
	const clean = markdown.startsWith('\uFEFF') ? markdown.slice(1) : markdown;
	const bomOffset = markdown.startsWith('\uFEFF') ? 1 : 0;

	if (!clean.startsWith('---')) return null;
	const firstNewline = clean.indexOf('\n');
	if (firstNewline === -1) return null;
	const opener = clean.slice(0, firstNewline).replace(/\r$/, '').trim();
	if (opener !== '---') return null;

	const lines = clean.slice(firstNewline + 1).split(/\r?\n/);
	let cursor = firstNewline + 1;
	const yamlLines: string[] = [];

	for (let i = 0; i < lines.length; i++) {
		const rawLine = lines[i] ?? '';
		const trimmed = rawLine.trim();
		const lineStep = rawLine.length + (clean[cursor + rawLine.length] === '\r' ? 2 : 1);
		if (trimmed === '---' || trimmed === '...') {
			const bodyStart = Math.min(clean.length, cursor + lineStep) + bomOffset;
			return {
				rawYaml: yamlLines.join('\n'),
				bodyStartIndex: bodyStart,
				lineEnding,
			};
		}
		yamlLines.push(rawLine);
		cursor += lineStep;
	}

	return null;
}

/** Normalizes a raw wikilink or Markdown link target into a clean note reference. */
export function normalizeLinkTarget(rawTarget: string): {
	target: string;
	subpath?: string;
	alias?: string;
} {
	let working = rawTarget.trim();
	if (working.startsWith('![[') && working.endsWith(']]')) {
		working = working.slice(3, -2).trim();
	} else if (working.startsWith('[[') && working.endsWith(']]')) {
		working = working.slice(2, -2).trim();
	}
	let alias: string | undefined;
	const pipeIdx = working.indexOf('|');
	if (pipeIdx !== -1) {
		alias = working.slice(pipeIdx + 1).trim() || undefined;
		working = working.slice(0, pipeIdx).trim();
	}

	let subpath: string | undefined;
	const hashIdx = working.indexOf('#');
	if (hashIdx !== -1) {
		subpath = working.slice(hashIdx).trim() || undefined;
		working = working.slice(0, hashIdx).trim();
	}

	if (working.startsWith('<') && working.endsWith('>')) {
		working = working.slice(1, -1).trim();
	}

	// Decode URI-encoded spaces in Markdown links like "My%20Note.md"
	if (working.includes('%')) {
		try {
			working = decodeURIComponent(working);
		} catch {
			// Keep original if malformed percent-encoding
		}
	}

	working = working.replace(/\\/g, '/').replace(/^\.\//, '').replace(/^\/+/, '');
	if (working.toLowerCase().endsWith('.md')) {
		working = working.slice(0, -3);
	}

	return { target: working.trim(), subpath, alias };
}

/** Extracts all wikilinks, embeds, and internal Markdown links from a single string value. */
export function extractLinksFromValue(property: string, value: string): PropertyLink[] {
	const results: PropertyLink[] = [];
	const seen = new Set<string>();

	// 1. Wikilinks and embeds: [[Target]], [[Target|Alias]], [[Target#Heading]], ![[Embed]]
	const wikiRegex = /(!?)\[\[([^[\]]+)\]\]/g;
	let match: RegExpExecArray | null;
	while ((match = wikiRegex.exec(value)) !== null) {
		const isEmbed = match[1] === '!';
		const inner = match[2] ?? '';
		const { target, subpath, alias } = normalizeLinkTarget(inner);
		if (!target) continue;
		const dedupeKey = `${property}::${target.toLowerCase()}`;
		if (seen.has(dedupeKey)) continue;
		seen.add(dedupeKey);
		results.push({
			property,
			raw: match[0],
			target,
			alias,
			subpath,
			kind: isEmbed ? 'embed' : 'wikilink',
		});
	}

	// 2. Internal Markdown links: [Label](Note.md) or [Label](Folder/Note.md#Heading "Optional title")
	const mdRegex = /\[([^\]]*)\]\(([^)\s]+(?:\s+[^)]*)?)\)/g;
	while ((match = mdRegex.exec(value)) !== null) {
		if (match.index > 0 && value[match.index - 1] === '!') continue;
		const label = (match[1] ?? '').trim();
		const rawDest = (match[2] ?? '').trim();
		const dest = rawDest.replace(/\s+(?:"[^"]*"|'[^']*')\s*$/, '').trim();
		if (/^(?:https?:|mailto:|obsidian:|file:|tel:|#)/i.test(dest)) continue;
		const { target, subpath } = normalizeLinkTarget(dest);
		if (!target) continue;
		const dedupeKey = `${property}::${target.toLowerCase()}`;
		if (seen.has(dedupeKey)) continue;
		seen.add(dedupeKey);
		results.push({
			property,
			raw: match[0],
			target,
			alias: label || undefined,
			subpath,
			kind: 'markdown',
		});
	}

	return results;
}

/** Unquotes a YAML scalar string while preserving interior characters. */
function unquoteYamlScalar(raw: string): string {
	const trimmed = raw.trim();
	if (trimmed.length >= 2 && trimmed.startsWith('"') && trimmed.endsWith('"')) {
		return trimmed.slice(1, -1).replace(/\\"/g, '"').replace(/\\\\/g, '\\');
	}
	if (trimmed.length >= 2 && trimmed.startsWith("'") && trimmed.endsWith("'")) {
		return trimmed.slice(1, -1).replace(/''/g, "'");
	}
	return trimmed;
}

/** Splits a YAML inline list like `["[[A]]", "[[B|Beta]]"]` safely respecting quotes and brackets. */
function splitInlineArray(raw: string): string[] {
	const inner = raw.trim().slice(1, -1);
	const items: string[] = [];
	let current = '';
	let quote: '"' | "'" | null = null;
	let bracketDepth = 0;

	for (let i = 0; i < inner.length; i++) {
		const ch = inner[i]!;
		if (quote) {
			current += ch;
			if (ch === quote && inner[i - 1] !== '\\') {
				quote = null;
			}
			continue;
		}
		if (ch === '"' || ch === "'") {
			quote = ch;
			current += ch;
			continue;
		}
		if (ch === '[') {
			bracketDepth++;
			current += ch;
			continue;
		}
		if (ch === ']') {
			bracketDepth = Math.max(0, bracketDepth - 1);
			current += ch;
			continue;
		}
		if (ch === ',' && bracketDepth === 0) {
			if (current.trim().length > 0) items.push(current.trim());
			current = '';
			continue;
		}
		current += ch;
	}
	if (current.trim().length > 0) items.push(current.trim());
	return items;
}

/**
 * Extracts all property links from a raw YAML frontmatter string.
 * Supports top-level scalars, inline arrays, multi-line block lists, and nested maps.
 */
export function extractPropertyLinksFromYaml(rawYaml: string): PropertyLink[] {
	const results: PropertyLink[] = [];
	const seenGlobal = new Set<string>();
	const lines = rawYaml.split(/\r?\n/);

	// Stack of { indent, key } for nested YAML objects
	const keyStack: Array<{ indent: number; key: string }> = [];
	let currentProperty = '';
	let inBlockScalar = false;
	let blockScalarIndent = -1;

	const pushFromText = (prop: string, text: string): void => {
		if (!prop) return;
		const unquoted = unquoteYamlScalar(text);
		for (const link of extractLinksFromValue(prop, unquoted)) {
			const key = `${link.property.toLowerCase()}::${link.target.toLowerCase()}`;
			if (seenGlobal.has(key)) continue;
			seenGlobal.add(key);
			results.push(link);
		}
	};

	for (const line of lines) {
		if (line.trim().length === 0 || line.trim().startsWith('#')) {
			continue;
		}

		const indentMatch = /^(\s*)/.exec(line);
		const indent = indentMatch?.[1]?.length ?? 0;
		const trimmed = line.trim();

		if (inBlockScalar) {
			if (indent > blockScalarIndent) {
				pushFromText(currentProperty, trimmed);
				continue;
			}
			inBlockScalar = false;
			blockScalarIndent = -1;
		}

		// List item under current property: "- [[Note]]"
		if (trimmed.startsWith('- ') || trimmed === '-') {
			const itemVal = trimmed.slice(1).trim();
			if (itemVal.startsWith('[') && itemVal.endsWith(']')) {
				for (const sub of splitInlineArray(itemVal)) {
					pushFromText(currentProperty, sub);
				}
			} else if (itemVal.length > 0) {
				pushFromText(currentProperty, itemVal);
			}
			continue;
		}

		// Key-value pair: "key: value" (supports quoted keys and unquoted keys containing spaces)
		const kvMatch = /^("(?:[^"\\]|\\.)+"|'(?:[^']|'')+'|[^:\s][^:]*?)\s*:(.*)$/.exec(trimmed);
		if (kvMatch) {
			const rawKey = unquoteYamlScalar((kvMatch[1] ?? '').trim());
			const rawVal = (kvMatch[2] ?? '').trim();

			while (keyStack.length > 0 && keyStack[keyStack.length - 1]!.indent >= indent) {
				keyStack.pop();
			}
			keyStack.push({ indent, key: rawKey });
			currentProperty = keyStack.map((k) => k.key).join('.');

			if (rawVal === '|' || rawVal === '>' || rawVal === '|-' || rawVal === '>-') {
				inBlockScalar = true;
				blockScalarIndent = indent;
				continue;
			}

			if (rawVal.startsWith('[') && !rawVal.startsWith('[[') && rawVal.endsWith(']')) {
				for (const item of splitInlineArray(rawVal)) {
					pushFromText(currentProperty, item);
				}
			} else if (rawVal.length > 0) {
				pushFromText(currentProperty, rawVal);
			}
		}
	}

	return results;
}

/** Extracts all property links from a Markdown document's YAML frontmatter. */
export function extractFrontmatterLinks(markdown: string): PropertyLink[] {
	const fm = extractFrontmatterRaw(markdown);
	if (!fm) return [];
	return extractPropertyLinksFromYaml(fm.rawYaml);
}

/** Extracts property links from an already-parsed frontmatter object (e.g. Obsidian metadataCache). */
export function extractPropertyLinksFromObject(
	frontmatter: Record<string, unknown> | null | undefined,
): PropertyLink[] {
	if (!frontmatter || typeof frontmatter !== 'object') return [];
	const results: PropertyLink[] = [];
	const seen = new Set<string>();

	const visit = (prefix: string, val: unknown): void => {
		if (typeof val === 'string') {
			for (const link of extractLinksFromValue(prefix, val)) {
				const key = `${link.property.toLowerCase()}::${link.target.toLowerCase()}`;
				if (seen.has(key)) continue;
				seen.add(key);
				results.push(link);
			}
			return;
		}
		if (Array.isArray(val)) {
			for (const item of val) {
				visit(prefix, item);
			}
			return;
		}
		if (val && typeof val === 'object') {
			for (const [k, v] of Object.entries(val as Record<string, unknown>)) {
				if (k === 'position') continue;
				const nextKey = prefix ? `${prefix}.${k}` : k;
				visit(nextKey, v);
			}
		}
	};

	for (const [k, v] of Object.entries(frontmatter)) {
		if (k === 'position') continue;
		visit(k, v);
	}

	return results;
}

/** Parses a comma- or newline-separated property list into normalized lowercase names. */
export function parsePropertyNameList(raw: string): string[] {
	return raw
		.split(/[\n,]+/)
		.map((s) => s.trim().toLowerCase())
		.filter((s) => s.length > 0);
}

/** Applies allowlist/blocklist filtering to extracted property links (Pro feature). */
export function filterPropertyLinks(
	links: readonly PropertyLink[],
	config: PropertyFilterConfig,
): PropertyLink[] {
	if (config.mode === 'all') return [...links];

	const matchSet = new Set(
		(config.mode === 'allowlist' ? config.allowlist : config.blocklist).map((k) =>
			k.trim().toLowerCase(),
		),
	);

	if (config.mode === 'allowlist') {
		if (matchSet.size === 0) return [];
		return links.filter((link) => {
			const lower = link.property.toLowerCase();
			const rootKey = lower.split('.')[0] ?? lower;
			return matchSet.has(lower) || matchSet.has(rootKey);
		});
	}

	// blocklist
	if (matchSet.size === 0) return [...links];
	return links.filter((link) => {
		const lower = link.property.toLowerCase();
		const rootKey = lower.split('.')[0] ?? lower;
		return !matchSet.has(lower) && !matchSet.has(rootKey);
	});
}
