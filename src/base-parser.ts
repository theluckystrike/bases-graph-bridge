import { normalizeLinkTarget } from './frontmatter';
import type {
	BaseFilterClause,
	BaseFilterGroup,
	BaseFilterTarget,
	BaseParseResult,
	VaultNoteSummary,
} from './types';

function unquote(value: string): string {
	const trimmed = value.trim();
	if (trimmed.length >= 2 && trimmed.startsWith('"') && trimmed.endsWith('"')) {
		return trimmed.slice(1, -1).replace(/\\"/g, '"');
	}
	if (trimmed.length >= 2 && trimmed.startsWith("'") && trimmed.endsWith("'")) {
		return trimmed.slice(1, -1).replace(/''/g, "'");
	}
	return trimmed;
}

/** Extracts filter clauses from a single normalized expression string (already unquoted from YAML). */
function parseClausesFromExpression(expr: string): BaseFilterClause[] {
	const clauses: BaseFilterClause[] = [];
	const trimmed = expr.trim();
	if (!trimmed) return clauses;

	const lineNegated = trimmed.startsWith('!');
	const body = lineNegated ? trimmed.slice(1).trim() : trimmed;
	let matchedStructured = false;
	let m: RegExpExecArray | null;

	// 1. file.hasLink("Target") or link("Target")
	const linkFnRegex = /(!?)(?:file\.hasLink|link)\(\s*(['"])([^'"]+)\2\s*\)/g;
	while ((m = linkFnRegex.exec(body)) !== null) {
		const negated = lineNegated !== (m[1] === '!');
		const { target } = normalizeLinkTarget(m[3] ?? '');
		if (target) {
			clauses.push({ kind: 'link', value: target, negated });
			matchedStructured = true;
		}
	}

	// 2. file.inFolder("Folder") or file.folder == "Folder" / != "Folder"
	const inFolderRegex = /(!?)file\.inFolder\(\s*(['"])([^'"]+)\2\s*\)/g;
	while ((m = inFolderRegex.exec(body)) !== null) {
		const negated = lineNegated !== (m[1] === '!');
		const folder = unquote(m[3] ?? '').replace(/^\/+|\/+$/g, '');
		if (folder) {
			clauses.push({ kind: 'folder', value: folder, negated });
			matchedStructured = true;
		}
	}
	const folderEqRegex = /file\.folder\s*(==|!=)\s*(['"])([^'"]+)\2/g;
	while ((m = folderEqRegex.exec(body)) !== null) {
		const negated = lineNegated !== (m[1] === '!=');
		const folder = unquote(m[3] ?? '').replace(/^\/+|\/+$/g, '');
		if (folder) {
			clauses.push({ kind: 'folder', value: folder, negated });
			matchedStructured = true;
		}
	}

	// 3. file.hasTag("tag") or file.tags.contains("tag")
	const hasTagRegex = /(!?)(?:file\.hasTag|file\.tags\.contains)\(\s*(['"])([^'"]+)\2\s*\)/g;
	while ((m = hasTagRegex.exec(body)) !== null) {
		const negated = lineNegated !== (m[1] === '!');
		const tag = unquote(m[3] ?? '').replace(/^#/, '').trim();
		if (tag) {
			clauses.push({ kind: 'tag', value: tag, negated });
			matchedStructured = true;
		}
	}

	// 4. Property equality/inequality: quoted string OR unquoted boolean/number (e.g. done == false, priority == 1)
	const propEqRegex =
		/(?:^|[\s(-])(?:note\.)?([A-Za-z][A-Za-z0-9_-]*)\s*(==|!=)\s*(?:(['"])([^'"]+)\3|(true|false|-?\d+(?:\.\d+)?))(?=$|[\s),])/g;
	while ((m = propEqRegex.exec(body)) !== null) {
		const key = (m[1] ?? '').trim();
		const op = m[2] ?? '==';
		const val = m[4] !== undefined ? unquote(m[4]) : (m[5] ?? '').trim();
		if (!key || key === 'file' || !val) continue;
		const negated = lineNegated !== (op === '!=');
		clauses.push({ kind: 'property', key, value: val, negated });
		matchedStructured = true;
	}

	// 5. Standalone wikilinks [[Note]] not already captured by structured link/property expressions
	if (!matchedStructured) {
		const wikiRegex = /\[\[([^[\]]+)\]\]/g;
		while ((m = wikiRegex.exec(body)) !== null) {
			const { target } = normalizeLinkTarget(m[1] ?? '');
			if (target) {
				clauses.push({ kind: 'link', value: target, negated: lineNegated });
			}
		}
	}

	return clauses;
}

/**
 * Parses an Obsidian `.base` YAML file to extract explicit link targets,
 * folder/tag/property filters, view names, and structured and/or/not filter groups
 * (including nested `- or:` / `- not:` / `- and:` blocks).
 */
export function parseBaseFile(baseContent: string): BaseParseResult {
	const linkTargets: string[] = [];
	const folderFilters: string[] = [];
	const tagFilters: string[] = [];
	const propertyFilters: Array<{ key: string; value: string }> = [];
	const targets: BaseFilterTarget[] = [];
	const viewNames: string[] = [];
	const topGroups: BaseFilterGroup[] = [];
	const viewGroups: BaseFilterGroup[][] = [];

	const seenLinks = new Set<string>();
	const seenFolders = new Set<string>();
	const seenTags = new Set<string>();
	const seenProps = new Set<string>();

	const recordTarget = (
		section: string,
		clause: BaseFilterClause,
		rawLine: string,
		inNotGroup: boolean,
	): void => {
		const effectiveNegated = inNotGroup ? !clause.negated : clause.negated;
		if (clause.kind === 'link') {
			const key = clause.value.toLowerCase();
			if (!seenLinks.has(key)) {
				seenLinks.add(key);
				if (!effectiveNegated) linkTargets.push(clause.value);
				targets.push({ section, kind: 'link', value: clause.value, raw: rawLine });
			}
		} else if (clause.kind === 'folder') {
			const key = clause.value.toLowerCase();
			if (!seenFolders.has(key)) {
				seenFolders.add(key);
				if (!effectiveNegated) folderFilters.push(clause.value);
				targets.push({ section, kind: 'folder', value: clause.value, raw: rawLine });
			}
		} else if (clause.kind === 'tag') {
			const key = clause.value.toLowerCase();
			if (!seenTags.has(key)) {
				seenTags.add(key);
				if (!effectiveNegated) tagFilters.push(clause.value);
				targets.push({ section, kind: 'tag', value: clause.value, raw: rawLine });
			}
		} else if (clause.kind === 'property' && clause.key) {
			const sig = `${clause.key.toLowerCase()}=${clause.value.toLowerCase()}`;
			if (!seenProps.has(sig)) {
				seenProps.add(sig);
				if (!effectiveNegated) propertyFilters.push({ key: clause.key, value: clause.value });
				targets.push({
					section,
					kind: 'property',
					value: `${clause.key}=${clause.value}`,
					raw: rawLine,
				});
			}
		}
	};

	const lines = baseContent.split(/\r?\n/);
	let currentTopSection = 'root';
	let viewIndex = -1;
	let inFilters = false;
	// Stack of active combinator scopes by indent so nested `- or:` / `- not:` pop back cleanly.
	let groupStack: Array<{ indent: number; group: BaseFilterGroup }> = [];

	const pushGroup = (
		section: string,
		combinator: 'and' | 'or' | 'not',
		indent: number,
	): BaseFilterGroup => {
		const group: BaseFilterGroup = { section, combinator, clauses: [], children: [] };
		const parent = groupStack[groupStack.length - 1];
		if (parent) {
			parent.group.children = parent.group.children ?? [];
			parent.group.children.push(group);
		} else if (currentTopSection === 'views' && viewIndex >= 0) {
			while (viewGroups.length <= viewIndex) viewGroups.push([]);
			viewGroups[viewIndex]!.push(group);
		} else {
			topGroups.push(group);
		}
		groupStack.push({ indent, group });
		return group;
	};

	const isInsideNot = (): boolean => groupStack.some((entry) => entry.group.combinator === 'not');

	const pruneGroup = (group: BaseFilterGroup): BaseFilterGroup | null => {
		const keptChildren = (group.children ?? [])
			.map((child) => pruneGroup(child))
			.filter((child): child is BaseFilterGroup => child !== null);
		if (group.clauses.length === 0 && keptChildren.length === 0) return null;
		return {
			section: group.section,
			combinator: group.combinator,
			clauses: group.clauses,
			children: keptChildren,
		};
	};

	const popToIndent = (indent: number): void => {
		while (groupStack.length > 0 && groupStack[groupStack.length - 1]!.indent >= indent) {
			groupStack.pop();
		}
	};

	for (const line of lines) {
		const trimmed = line.trim();
		if (trimmed.length === 0 || trimmed.startsWith('#')) continue;

		const indent = line.length - line.trimStart().length;
		if (indent === 0) {
			const topKeyMatch = /^([A-Za-z0-9_-]+)\s*:(.*)$/.exec(trimmed);
			if (topKeyMatch) {
				currentTopSection = topKeyMatch[1] ?? 'root';
				inFilters = currentTopSection === 'filters';
				groupStack = [];
				const inlineVal = (topKeyMatch[2] ?? '').trim();
				if (inFilters && inlineVal.length > 0) {
					const clauses = parseClausesFromExpression(unquote(inlineVal));
					if (clauses.length > 0) {
						const grp = pushGroup('filters', 'and', 0);
						for (const c of clauses) {
							grp.clauses.push(c);
							recordTarget('filters', c, trimmed, false);
						}
					}
				}
				continue;
			}
		}

		if (currentTopSection === 'views') {
			if (indent <= 2 && trimmed.startsWith('- ')) {
				viewIndex++;
				inFilters = false;
				groupStack = [];
				const nameInline = /^-\s*name\s*:\s*(.+)$/.exec(trimmed);
				if (nameInline) {
					const vName = unquote(nameInline[1] ?? '');
					if (vName) viewNames.push(vName);
				}
				continue;
			}
			const viewNameMatch = /^name\s*:\s*(.+)$/.exec(trimmed);
			if (viewNameMatch && indent <= 4) {
				if (viewIndex < 0) viewIndex = 0;
				const vName = unquote(viewNameMatch[1] ?? '');
				if (vName) viewNames.push(vName);
				continue;
			}
			const viewFiltersMatch = /^filters\s*:(.*)$/.exec(trimmed);
			if (viewFiltersMatch) {
				inFilters = true;
				groupStack = [];
				const inlineVal = (viewFiltersMatch[1] ?? '').trim();
				const secLabel = viewIndex >= 0 ? `views[${viewIndex}]` : 'views';
				if (inlineVal.length > 0) {
					const clauses = parseClausesFromExpression(unquote(inlineVal));
					if (clauses.length > 0) {
						const grp = pushGroup(secLabel, 'and', indent);
						for (const c of clauses) {
							grp.clauses.push(c);
							recordTarget(secLabel, c, trimmed, false);
						}
					}
				}
				continue;
			}
			if (
				indent <= 4 &&
				/^[A-Za-z0-9_-]+\s*:/.test(trimmed) &&
				!/^(?:and|or|not)\s*:/.test(trimmed)
			) {
				inFilters = false;
				groupStack = [];
				continue;
			}
		}

		const sectionLabel =
			currentTopSection === 'views' && viewIndex >= 0
				? `views[${viewIndex}]`
				: currentTopSection;

		// Strip optional list marker "- " before checking for combinator headers (`and:`, `- or:`, `- not:`)
		const isListItem = trimmed.startsWith('- ');
		const withoutBullet = isListItem ? trimmed.slice(2).trim() : trimmed;

		const combMatch = /^(and|or|not)\s*:(.*)$/.exec(withoutBullet);
		if (inFilters && combMatch) {
			popToIndent(indent);
			const comb = combMatch[1] as 'and' | 'or' | 'not';
			const grp = pushGroup(sectionLabel, comb, indent);
			const inlineVal = (combMatch[2] ?? '').trim();
			if (inlineVal.length > 0) {
				const clauses = parseClausesFromExpression(unquote(inlineVal));
				const negatedScope = isInsideNot();
				for (const c of clauses) {
					grp.clauses.push(c);
					recordTarget(sectionLabel, c, trimmed, negatedScope);
				}
			}
			continue;
		}

		const expr = unquote(withoutBullet);
		const clauses = parseClausesFromExpression(expr);
		if (clauses.length > 0) {
			if (inFilters) {
				popToIndent(indent);
				const currentEntry = groupStack[groupStack.length - 1];
				const targetGroup = currentEntry
					? currentEntry.group
					: pushGroup(sectionLabel, 'and', Math.max(0, indent - 1));
				const negatedScope = isInsideNot();
				for (const c of clauses) {
					targetGroup.clauses.push(c);
					recordTarget(sectionLabel, c, trimmed, negatedScope);
				}
			} else {
				for (const c of clauses) {
					if (c.kind === 'link') {
						recordTarget(sectionLabel, c, trimmed, false);
					}
				}
			}
		}
	}

	const prunedTopGroups = topGroups
		.map((g) => pruneGroup(g))
		.filter((g): g is BaseFilterGroup => g !== null);
	const filteredViewGroups = viewGroups.map((vg) =>
		vg.map((g) => pruneGroup(g)).filter((g): g is BaseFilterGroup => g !== null),
	);
	const totalViews = Math.max(viewIndex + 1, viewNames.length, filteredViewGroups.length);
	const hasUnfilteredView =
		totalViews > 0 &&
		Array.from({ length: totalViews }, (_, idx) => filteredViewGroups[idx] ?? []).some(
			(vg) => vg.length === 0,
		);

	return {
		linkTargets,
		folderFilters,
		tagFilters,
		propertyFilters,
		topGroups: prunedTopGroups,
		viewGroups: filteredViewGroups.filter((vg) => vg.length > 0),
		hasUnfilteredView,
		targets,
		viewNames,
	};
}

function noteMatchesFolder(noteFolder: string, filterFolder: string): boolean {
	const nf = noteFolder.replace(/^\/+|\/+$/g, '').toLowerCase();
	const ff = filterFolder.replace(/^\/+|\/+$/g, '').toLowerCase();
	return nf === ff || nf.startsWith(`${ff}/`);
}

function noteHasTag(noteTags: readonly string[], filterTag: string): boolean {
	const needle = filterTag.replace(/^#/, '').toLowerCase();
	return noteTags.some((t) => {
		const clean = t.replace(/^#/, '').toLowerCase();
		return clean === needle || clean.startsWith(`${needle}/`);
	});
}

function noteMatchesProperty(
	frontmatter: Record<string, unknown>,
	key: string,
	value: string,
): boolean {
	const targetLower = value.toLowerCase();
	for (const [k, v] of Object.entries(frontmatter)) {
		if (k.toLowerCase() !== key.toLowerCase()) continue;
		if (typeof v === 'string' && v.trim().toLowerCase() === targetLower) return true;
		if (typeof v === 'number' && String(v) === value) return true;
		if (typeof v === 'boolean' && String(v) === targetLower) return true;
		if (Array.isArray(v)) {
			if (v.some((item) => typeof item === 'string' && item.trim().toLowerCase() === targetLower)) {
				return true;
			}
		}
	}
	return false;
}

/** True only if the note links to `linkTarget` in its frontmatter properties or body links. */
function noteMatchesLink(note: VaultNoteSummary, linkTarget: string): boolean {
	const targetLower = linkTarget.toLowerCase();
	const targetBasename = targetLower.split('/').pop() ?? targetLower;
	for (const l of note.propertyLinks) {
		const lt = l.target.toLowerCase();
		const ltBasename = lt.split('/').pop() ?? lt;
		if (lt === targetLower || lt === targetBasename || ltBasename === targetLower) return true;
	}
	if (note.bodyLinks) {
		for (const bl of note.bodyLinks) {
			const bt = bl.toLowerCase();
			const btBasename = bt.split('/').pop() ?? bt;
			if (bt === targetLower || bt === targetBasename || btBasename === targetLower) return true;
		}
	}
	return false;
}

function evaluateClause(note: VaultNoteSummary, clause: BaseFilterClause): boolean {
	let matched = false;
	if (clause.kind === 'folder') {
		matched = noteMatchesFolder(note.folder, clause.value);
	} else if (clause.kind === 'tag') {
		matched = noteHasTag(note.tags, clause.value);
	} else if (clause.kind === 'property' && clause.key) {
		matched = noteMatchesProperty(note.frontmatter, clause.key, clause.value);
	} else if (clause.kind === 'link') {
		matched = noteMatchesLink(note, clause.value);
	}
	return clause.negated ? !matched : matched;
}

function evaluateGroup(note: VaultNoteSummary, group: BaseFilterGroup): boolean {
	const results: boolean[] = [
		...group.clauses.map((c) => evaluateClause(note, c)),
		...(group.children ?? []).map((child) => evaluateGroup(note, child)),
	];
	if (results.length === 0) return true;
	if (group.combinator === 'or') {
		return results.some(Boolean);
	}
	if (group.combinator === 'not') {
		return !results.some(Boolean);
	}
	return results.every(Boolean);
}

/**
 * Evaluates a parsed `.base` file against vault note summaries to find matching note paths.
 * Top-level filter groups are ANDed; per-view filter groups are unioned across views.
 */
export function evaluateBaseMatches(
	parsed: BaseParseResult,
	notes: readonly VaultNoteSummary[],
): string[] {
	const hasTop = parsed.topGroups.length > 0;
	const hasViews = parsed.viewGroups.length > 0;
	if (!hasTop && !hasViews) return [];

	const matched: string[] = [];

	for (const note of notes) {
		if (note.bridgeKind === 'base') continue;

		if (hasTop && !parsed.topGroups.every((g) => evaluateGroup(note, g))) {
			continue;
		}

		if (hasViews && !parsed.hasUnfilteredView) {
			const matchesAnyView = parsed.viewGroups.some((groups) =>
				groups.every((g) => evaluateGroup(note, g)),
			);
			if (!matchesAnyView) continue;
		}

		matched.push(note.path);
	}

	return matched.sort((a, b) => a.localeCompare(b));
}

/**
 * Computes all unique Graph View wikilink targets for a `.base` file (matched notes + explicit link targets).
 * Deduplicates bare note names against full matched paths so the same note is never emitted twice.
 */
export function collectBaseBridgeTargets(
	parsed: BaseParseResult,
	matchedNotePaths: readonly string[],
): string[] {
	const seenFull = new Set<string>();
	const seenBasenames = new Set<string>();
	const targets: string[] = [];

	// Prefer full matched vault paths first
	for (const notePath of matchedNotePaths) {
		const clean = notePath.replace(/\.md$/i, '').trim();
		if (!clean) continue;
		const fullKey = clean.toLowerCase();
		if (seenFull.has(fullKey)) continue;
		seenFull.add(fullKey);
		const basename = fullKey.split('/').pop() ?? fullKey;
		seenBasenames.add(basename);
		targets.push(clean);
	}

	// Add explicit link targets not already represented by a matched note path
	for (const explicit of parsed.linkTargets) {
		const clean = explicit.replace(/\.md$/i, '').trim();
		if (!clean) continue;
		const fullKey = clean.toLowerCase();
		if (seenFull.has(fullKey)) continue;
		if (!clean.includes('/') && seenBasenames.has(fullKey)) continue;
		seenFull.add(fullKey);
		targets.push(clean);
	}

	return targets.sort((a, b) => a.localeCompare(b));
}
