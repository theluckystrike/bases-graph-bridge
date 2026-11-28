export type BridgeStyle = 'callout' | 'compact';

export type PropertyFilterMode = 'all' | 'allowlist' | 'blocklist';

export type ProUpgradeSurface = 'settings' | 'inspector' | 'modal' | 'whatpro' | 'notice';

export interface PropertyLink {
	/** Dot-delimited frontmatter property key (e.g. "related" or "meta.parent"). */
	property: string;
	/** Raw matched link token as written in frontmatter (e.g. "[[Roadmap#Q4|Q4 Plan]]"). */
	raw: string;
	/** Normalized note target without heading, block ref, alias, or trailing .md. */
	target: string;
	/** Optional display alias if specified. */
	alias?: string;
	/** Optional heading/block subpath (e.g. "#Q4" or "^abc"). */
	subpath?: string;
	/** Link syntax detected. */
	kind: 'wikilink' | 'embed' | 'markdown';
}

export interface PropertyFilterConfig {
	mode: PropertyFilterMode;
	allowlist: string[];
	blocklist: string[];
}

export interface BaseFilterTarget {
	/** Source expression or section inside the .base file (e.g. "filters", "views[0].filters"). */
	section: string;
	/** Kind of filter target discovered in the .base file. */
	kind: 'link' | 'folder' | 'tag' | 'property';
	/** Normalized target value (note name, folder path, tag without #, or key=value). */
	value: string;
	/** Raw filter line or expression. */
	raw: string;
}

export interface BaseFilterClause {
	kind: 'link' | 'folder' | 'tag' | 'property';
	value: string;
	key?: string;
	negated: boolean;
}

export interface BaseFilterGroup {
	section: string;
	combinator: 'and' | 'or' | 'not';
	clauses: BaseFilterClause[];
	children?: BaseFilterGroup[];
}

export interface BaseParseResult {
	/** Explicit wikilink/link() targets found in filters, views, or formulas. */
	linkTargets: string[];
	/** Folder filters (file.inFolder("...") or file.folder == "..."). */
	folderFilters: string[];
	/** Tag filters (file.hasTag("...") or #tag). */
	tagFilters: string[];
	/** Property equality filters (e.g. status == "active"). */
	propertyFilters: Array<{ key: string; value: string }>;
	/** Structured filter groups preserving top-level vs per-view and and/or/not semantics. */
	topGroups: BaseFilterGroup[];
	/** Per-view filter groups (a note matches if it matches any view that defines filters). */
	viewGroups: BaseFilterGroup[][];
	/** True when at least one view in `views:` has no view-level filters (so all top-level matches appear). */
	hasUnfilteredView?: boolean;
	/** All structured targets in order of discovery. */
	targets: BaseFilterTarget[];
	/** View names defined in the .base file. */
	viewNames: string[];
}

export interface VaultNoteSummary {
	path: string;
	basename: string;
	folder: string;
	tags: string[];
	frontmatter: Record<string, unknown>;
	propertyLinks: PropertyLink[];
	/** Normalized outgoing wikilink/embed targets found in the note body (from metadataCache). */
	bodyLinks?: string[];
	hasBridgeBlock: boolean;
	bridgeSource?: string;
	bridgeKind?: 'base' | 'frontmatter';
}

export interface VaultBaseSummary {
	path: string;
	basename: string;
	parsed: BaseParseResult;
	matchedNotePaths: string[];
}

export interface BridgeMarkerInfo {
	kind: 'base' | 'frontmatter';
	source?: string;
	startIndex: number;
	endIndex: number;
	rawBlock: string;
}

export interface BridgeBlockOptions {
	kind: 'base' | 'frontmatter';
	source?: string;
	style: BridgeStyle;
	calloutTitle?: string;
	includePropertyLabels?: boolean;
}

export interface BridgeLinkEntry {
	target: string;
	property?: string;
}

export interface BridgeUpdateResult {
	content: string;
	changed: boolean;
	action: 'inserted' | 'updated' | 'unchanged';
	linkCount: number;
	lineEnding: '\n' | '\r\n';
}

export interface BridgeRemoveResult {
	content: string;
	removed: boolean;
	hadUserContent: boolean;
	lineEnding: '\n' | '\r\n';
}

export interface BrokenPropertyLink {
	sourcePath: string;
	sourceKind: 'note' | 'base';
	property: string;
	target: string;
	raw: string;
}

export interface UnbridgedNoteItem {
	path: string;
	linkCount: number;
	targets: string[];
}

export interface OrphanedBridgeItem {
	path: string;
	kind: 'base' | 'frontmatter';
	source?: string;
	reason: 'missing-base' | 'no-property-links';
}

export interface AuditReport {
	brokenLinks: BrokenPropertyLink[];
	unbridgedNotes: UnbridgedNoteItem[];
	orphanedBridges: OrphanedBridgeItem[];
	totalNotesScanned: number;
	totalBasesScanned: number;
	totalPropertyLinks: number;
}

export interface RollbackSnapshotEntry {
	path: string;
	existedBefore: boolean;
	previousContent: string;
}

export interface RollbackSnapshot {
	id: string;
	timestamp: number;
	label: string;
	entries: RollbackSnapshotEntry[];
}

export interface BasesGraphBridgeSettings {
	bridgeStyle: BridgeStyle;
	bridgeFolder: string;
	bridgeSuffix: string;
	calloutTitle: string;
	includePropertyLabels: boolean;
	// Pro settings
	autoSyncEnabled: boolean;
	autoSyncDebounceMs: number;
	propertyFilterMode: PropertyFilterMode;
	propertyAllowlist: string;
	propertyBlocklist: string;
}
