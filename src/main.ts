import { Notice, Plugin, TFile, getAllTags, normalizePath } from 'obsidian';
import type { SponsorsManager } from './license/index';
import { createGitHubSponsors } from './license/github-obsidian';
import { runVaultAudit } from './audit';
import { collectBaseBridgeTargets, evaluateBaseMatches, parseBaseFile } from './base-parser';
import {
	buildBaseBridgeNotePath,
	buildNewBaseBridgeNote,
	findBridgeMarker,
	removeBridgeBlock,
	upsertBridgeBlock,
} from './bridge';
import {
	extractFrontmatterLinks,
	filterPropertyLinks,
	normalizeLinkTarget,
	parsePropertyNameList,
} from './frontmatter';
import { INSPECTOR_VIEW_TYPE, PropertyLinkInspectorView } from './inspector-view';
import { AuditReportModal, BasePickerModal, CleanupConfirmModal } from './modals';
import {
	SPONSORS,
	bindPro,
	bindWhatPro,
	isPro,
	onProChange,
	proNotice,
	resetPro,
} from './pro';
import {
	BasesGraphBridgeSettingTab,
	DEFAULT_SETTINGS,
	normalizeSettings,
} from './settings';
import type {
	BasesGraphBridgeSettings,
	PropertyFilterConfig,
	RollbackSnapshot,
	RollbackSnapshotEntry,
	VaultBaseSummary,
	VaultNoteSummary,
} from './types';
import { WhatProModal } from './what-pro';

const MAX_ROLLBACK_SNAPSHOTS = 10;

export default class BasesGraphBridgePlugin extends Plugin {
	settings: BasesGraphBridgeSettings = { ...DEFAULT_SETTINGS };
	pro: SponsorsManager | null = null;
	private rollbackStack: RollbackSnapshot[] = [];
	private autoSyncTimer: number | null = null;
	private syncDepth = 0;

	private get isSyncing(): boolean {
		return this.syncDepth > 0;
	}

	async onload(): Promise<void> {
		await this.loadSettings();

		this.pro = createGitHubSponsors(this.app, this.manifest.id, SPONSORS, this);
		this.pro.init();
		bindPro(this.pro);
		bindWhatPro(() => this.openWhatProModal());

		this.app.workspace.onLayoutReady(() => {
			void this.pro?.refresh();
		});

		this.registerView(
			INSPECTOR_VIEW_TYPE,
			(leaf) => new PropertyLinkInspectorView(leaf, this),
		);

		this.addRibbonIcon('git-fork', 'Open property link inspector', () => {
			void this.activateInspectorView();
		});

		this.addSettingTab(new BasesGraphBridgeSettingTab(this.app, this));

		// Free commands
		this.addCommand({
			id: 'open-inspector',
			name: 'Open property link inspector',
			callback: () => {
				void this.activateInspectorView();
			},
		});

		this.addCommand({
			id: 'bridge-single-base',
			name: 'Generate link bridge for a base file',
			callback: () => {
				const active = this.app.workspace.getActiveFile();
				if (active && active.extension.toLowerCase() === 'base') {
					void this.bridgeSingleBaseFile(active);
					return;
				}
				const bases = this.getBaseFiles();
				if (bases.length === 0) {
					new Notice('No .base files found in this vault.');
					return;
				}
				new BasePickerModal(this.app, bases, (file) => {
					void this.bridgeSingleBaseFile(file);
				}).open();
			},
		});

		this.addCommand({
			id: 'bridge-active-note',
			name: 'Generate frontmatter link bridge in active note',
			callback: () => {
				void this.bridgeActiveNote();
			},
		});

		// Pro commands
		this.addCommand({
			id: 'sync-vault-bridges',
			name: 'Sync all bases and frontmatter link bridges across vault (pro)',
			callback: () => {
				void this.runVaultWideSync();
			},
		});

		this.addCommand({
			id: 'audit-property-links',
			name: 'Audit orphan and broken property links (pro)',
			callback: () => {
				void this.openAuditReport();
			},
		});

		this.addCommand({
			id: 'safe-cleanup-bridges',
			name: 'Clean up all managed graph bridges safely (pro)',
			callback: () => {
				void this.openSafeCleanupModal();
			},
		});

		this.addCommand({
			id: 'rollback-last-sync',
			name: 'Rollback last vault graph sync (pro)',
			callback: () => {
				void this.rollbackLastSync();
			},
		});

		this.addCommand({
			id: 'what-pro-adds',
			name: 'What pro adds',
			callback: () => {
				this.openWhatProModal();
			},
		});

		// Context menu entry for .base files
		this.registerEvent(
			this.app.workspace.on('file-menu', (menu, file) => {
				if (file instanceof TFile && file.extension.toLowerCase() === 'base') {
					menu.addItem((item) => {
						item
							.setTitle('Generate graph view link bridge')
							.setIcon('git-fork')
							.onClick(() => {
								void this.bridgeSingleBaseFile(file);
							});
					});
				}
			}),
		);

		// Pro debounced auto-sync on vault modify
		this.registerEvent(
			this.app.vault.on('modify', (file) => {
				if (this.isSyncing) return;
				if (!this.settings.autoSyncEnabled || !isPro()) return;
				if (!(file instanceof TFile)) return;
				const ext = file.extension.toLowerCase();
				if (ext !== 'md' && ext !== 'base') return;
				this.scheduleAutoSync();
			}),
		);
	}

	onunload(): void {
		if (this.autoSyncTimer !== null) {
			window.clearTimeout(this.autoSyncTimer);
			this.autoSyncTimer = null;
		}
		resetPro();
	}

	isProActive(): boolean {
		return isPro();
	}

	subscribeProChange(cb: () => void): () => void {
		return onProChange(cb);
	}

	getRollbackCount(): number {
		return this.rollbackStack.length;
	}

	openWhatProModal(): void {
		new WhatProModal(this.app, isPro()).open();
	}

	async loadSettings(): Promise<void> {
		this.settings = normalizeSettings(await this.loadData());
	}

	async saveSettings(): Promise<void> {
		await this.saveData(this.settings);
	}

	async updateSetting(key: string, value: unknown): Promise<void> {
		const next = normalizeSettings({ ...this.settings, [key]: value });
		this.settings = next;
		await this.saveSettings();
		this.refreshInspectorViews();
	}

	async activateInspectorView(): Promise<void> {
		const { workspace } = this.app;
		let leaf = workspace.getLeavesOfType(INSPECTOR_VIEW_TYPE)[0];
		if (!leaf) {
			const rightLeaf = workspace.getRightLeaf(false);
			if (!rightLeaf) return;
			leaf = rightLeaf;
			await leaf.setViewState({ type: INSPECTOR_VIEW_TYPE, active: true });
		}
		await workspace.revealLeaf(leaf);
	}

	private refreshInspectorViews(): void {
		for (const leaf of this.app.workspace.getLeavesOfType(INSPECTOR_VIEW_TYPE)) {
			const view = leaf.view;
			if (view instanceof PropertyLinkInspectorView) {
				void view.refresh();
			}
		}
	}

	private getBaseFiles(): TFile[] {
		return this.app.vault
			.getFiles()
			.filter((f) => f.extension.toLowerCase() === 'base')
			.sort((a, b) => a.path.localeCompare(b.path));
	}

	private getActiveFilterConfig(): PropertyFilterConfig {
		if (!isPro()) {
			return { mode: 'all', allowlist: [], blocklist: [] };
		}
		return {
			mode: this.settings.propertyFilterMode,
			allowlist: parsePropertyNameList(this.settings.propertyAllowlist),
			blocklist: parsePropertyNameList(this.settings.propertyBlocklist),
		};
	}

	async collectVaultNotes(): Promise<VaultNoteSummary[]> {
		const mdFiles = this.app.vault.getMarkdownFiles();
		const filterCfg = this.getActiveFilterConfig();
		const summaries: VaultNoteSummary[] = [];

		for (const file of mdFiles) {
			const content = await this.app.vault.cachedRead(file);
			const rawLinks = extractFrontmatterLinks(content);
			const propertyLinks = filterPropertyLinks(rawLinks, filterCfg);
			const marker = findBridgeMarker(content);
			const cache = this.app.metadataCache.getFileCache(file);
			const fm = (cache?.frontmatter ?? {}) as Record<string, unknown>;
			const tags: string[] = cache ? (getAllTags(cache) ?? []) : [];

			const bodyLinks: string[] = [];
			const isInsideManagedBridge = (offset: number | undefined): boolean =>
				Boolean(
					marker &&
						typeof offset === 'number' &&
						offset >= marker.startIndex &&
						offset < marker.endIndex,
				);
			if (cache?.links) {
				for (const l of cache.links) {
					if (isInsideManagedBridge(l.position?.start?.offset)) continue;
					const { target } = normalizeLinkTarget(l.link);
					if (target) bodyLinks.push(target);
				}
			}
			if (cache?.embeds) {
				for (const e of cache.embeds) {
					if (isInsideManagedBridge(e.position?.start?.offset)) continue;
					const { target } = normalizeLinkTarget(e.link);
					if (target) bodyLinks.push(target);
				}
			}

			summaries.push({
				path: file.path,
				basename: file.basename,
				folder: file.parent?.path ?? '',
				tags,
				frontmatter: fm,
				propertyLinks,
				bodyLinks,
				hasBridgeBlock: Boolean(marker),
				bridgeKind: marker?.kind,
				bridgeSource: marker?.source,
			});
		}

		return summaries;
	}

	async collectVaultBases(notes: readonly VaultNoteSummary[]): Promise<VaultBaseSummary[]> {
		const baseFiles = this.getBaseFiles();
		const bases: VaultBaseSummary[] = [];

		for (const file of baseFiles) {
			const content = await this.app.vault.cachedRead(file);
			const parsed = parseBaseFile(content);
			const matchedNotePaths = evaluateBaseMatches(parsed, notes);
			bases.push({
				path: file.path,
				basename: file.basename,
				parsed,
				matchedNotePaths,
			});
		}

		return bases;
	}

	private async ensureFolderExists(filePath: string): Promise<void> {
		const lastSlash = filePath.lastIndexOf('/');
		if (lastSlash === -1) return;
		const folderPath = normalizePath(filePath.slice(0, lastSlash));
		if (!folderPath) return;
		const existing = this.app.vault.getAbstractFileByPath(folderPath);
		if (!existing) {
			await this.app.vault.createFolder(folderPath);
		}
	}

	/** Free: 1-click generate or refresh managed link bridge note for a single `.base` file. */
	async bridgeSingleBaseFile(baseFile: TFile): Promise<string | null> {
		this.syncDepth++;
		try {
			const baseContent = await this.app.vault.cachedRead(baseFile);
			const parsed = parseBaseFile(baseContent);
			const notes = await this.collectVaultNotes();
			const matched = evaluateBaseMatches(parsed, notes);
			const targets = collectBaseBridgeTargets(parsed, matched);

			const targetPath = normalizePath(
				buildBaseBridgeNotePath(
					baseFile.path,
					this.settings.bridgeFolder,
					this.settings.bridgeSuffix,
				),
			);

			const entries = targets.map((t) => ({ target: t }));
			const existing = this.app.vault.getAbstractFileByPath(targetPath);

			if (existing instanceof TFile) {
				let action: 'inserted' | 'updated' | 'unchanged' = 'unchanged';
				await this.app.vault.process(existing, (current) => {
					const res = upsertBridgeBlock(current, entries, {
						kind: 'base',
						source: baseFile.path,
						style: this.settings.bridgeStyle,
						calloutTitle: this.settings.calloutTitle,
						includePropertyLabels: false,
					});
					action = res.action;
					return res.changed ? res.content : current;
				});
				new Notice(
					action === 'unchanged'
						? `Bridge already up to date for ${baseFile.basename} (${entries.length} links).`
						: `Updated Base bridge ${targetPath} (${entries.length} links).`,
				);
				return targetPath;
			}

			await this.ensureFolderExists(targetPath);
			const initialContent = buildNewBaseBridgeNote(baseFile.path, entries, {
				style: this.settings.bridgeStyle,
				calloutTitle: this.settings.calloutTitle,
				includePropertyLabels: false,
			});
			await this.app.vault.create(targetPath, initialContent);
			new Notice(`Created Base bridge ${targetPath} (${entries.length} links).`);
			return targetPath;
		} finally {
			this.syncDepth = Math.max(0, this.syncDepth - 1);
			this.refreshInspectorViews();
		}
	}

	/** Free: 1-click generate or refresh managed frontmatter link bridge in the active Markdown note. */
	async bridgeActiveNote(): Promise<boolean> {
		const active = this.app.workspace.getActiveFile();
		if (!active || active.extension.toLowerCase() !== 'md') {
			new Notice('Open a Markdown note to bridge its frontmatter property links.');
			return false;
		}

		// Protect companion .base bridge notes: refresh from source .base instead of overwriting as frontmatter.
		const initialContent = await this.app.vault.cachedRead(active);
		const existingMarker = findBridgeMarker(initialContent);
		if (existingMarker?.kind === 'base') {
			if (existingMarker.source) {
				const sourceFile = this.app.vault.getAbstractFileByPath(existingMarker.source);
				if (sourceFile instanceof TFile) {
					await this.bridgeSingleBaseFile(sourceFile);
					return true;
				}
				new Notice(`Source .base file "${existingMarker.source}" not found; bridge note left unchanged.`);
				return false;
			}
			new Notice('This note is a managed Base bridge; refresh it from its source .base file.');
			return false;
		}

		const filterCfg = this.getActiveFilterConfig();
		let action: 'inserted' | 'updated' | 'unchanged' = 'unchanged';
		let count = 0;
		let skippedBaseNote = false;

		this.syncDepth++;
		try {
			await this.app.vault.process(active, (current) => {
				const freshMarker = findBridgeMarker(current);
				if (freshMarker?.kind === 'base') {
					skippedBaseNote = true;
					return current;
				}
				const rawLinks = extractFrontmatterLinks(current);
				const links = filterPropertyLinks(rawLinks, filterCfg);
				const entries = links.map((l) => ({ target: l.target, property: l.property }));
				count = entries.length;
				if (entries.length === 0 && !freshMarker) {
					return current;
				}
				const res = upsertBridgeBlock(current, entries, {
					kind: 'frontmatter',
					style: this.settings.bridgeStyle,
					calloutTitle: this.settings.calloutTitle,
					includePropertyLabels: this.settings.includePropertyLabels,
				});
				action = res.action;
				return res.changed ? res.content : current;
			});

			if (skippedBaseNote) {
				new Notice('This note is a managed Base bridge; refresh it from its source .base file.');
				return false;
			}

			if (count === 0 && action === 'unchanged') {
				new Notice('No frontmatter property links found in the active note.');
				return false;
			}

			new Notice(
				action === 'unchanged'
					? `Frontmatter bridge already up to date (${count} links).`
					: `Bridged ${count} frontmatter property links in ${active.basename}.`,
			);
			return true;
		} finally {
			this.syncDepth = Math.max(0, this.syncDepth - 1);
			this.refreshInspectorViews();
		}
	}

	/** Pro: vault-wide sync of all `.base` files and frontmatter property links with atomic writes and rollback snapshot. */
	async runVaultWideSync(silent = false): Promise<{ updated: number; created: number }> {
		if (!isPro()) {
			if (!silent) {
				proNotice('Vault-wide Bases and property graph sync is a Pro feature.');
			}
			return { updated: 0, created: 0 };
		}

		if (this.isSyncing) return { updated: 0, created: 0 };
		this.syncDepth++;

		const snapshotEntries: RollbackSnapshotEntry[] = [];
		const filterCfg = this.getActiveFilterConfig();
		let updated = 0;
		let created = 0;

		try {
			const notes = await this.collectVaultNotes();

			// 1. Sync every Markdown note with frontmatter property links first (atomic inside vault.process)
			for (const note of notes) {
				if (note.bridgeKind === 'base') continue;
				if (note.propertyLinks.length === 0 && !note.hasBridgeBlock) continue;

				const file = this.app.vault.getAbstractFileByPath(note.path);
				if (!(file instanceof TFile)) continue;

				let snapshotBefore: string | null = null;
				await this.app.vault.process(file, (current) => {
					snapshotBefore = null;
					const freshMarker = findBridgeMarker(current);
					if (freshMarker?.kind === 'base') return current;
					const freshLinks = filterPropertyLinks(extractFrontmatterLinks(current), filterCfg);
					if (freshLinks.length === 0 && !freshMarker) return current;
					const entries = freshLinks.map((l) => ({
						target: l.target,
						property: l.property,
					}));
					const res = upsertBridgeBlock(current, entries, {
						kind: 'frontmatter',
						style: this.settings.bridgeStyle,
						calloutTitle: this.settings.calloutTitle,
						includePropertyLabels: this.settings.includePropertyLabels,
					});
					if (!res.changed) return current;
					snapshotBefore = current;
					return res.content;
				});
				if (snapshotBefore !== null) {
					snapshotEntries.push({
						path: file.path,
						existedBefore: true,
						previousContent: snapshotBefore,
					});
					updated++;
				}
			}

			// 2. Sync every .base file -> companion bridge note using fresh note summaries (atomic via vault.process)
			const freshNotes = updated > 0 ? await this.collectVaultNotes() : notes;
			const bases = await this.collectVaultBases(freshNotes);

			for (const base of bases) {
				const targets = collectBaseBridgeTargets(base.parsed, base.matchedNotePaths);
				const entries = targets.map((t) => ({ target: t }));
				const targetPath = normalizePath(
					buildBaseBridgeNotePath(
						base.path,
						this.settings.bridgeFolder,
						this.settings.bridgeSuffix,
					),
				);
				const existing = this.app.vault.getAbstractFileByPath(targetPath);

				if (existing instanceof TFile) {
					let snapshotBefore: string | null = null;
					await this.app.vault.process(existing, (current) => {
						snapshotBefore = null;
						const res = upsertBridgeBlock(current, entries, {
							kind: 'base',
							source: base.path,
							style: this.settings.bridgeStyle,
							calloutTitle: this.settings.calloutTitle,
							includePropertyLabels: false,
						});
						if (!res.changed) return current;
						snapshotBefore = current;
						return res.content;
					});
					if (snapshotBefore !== null) {
						snapshotEntries.push({
							path: targetPath,
							existedBefore: true,
							previousContent: snapshotBefore,
						});
						updated++;
					}
				} else if (entries.length > 0) {
					await this.ensureFolderExists(targetPath);
					const content = buildNewBaseBridgeNote(base.path, entries, {
						style: this.settings.bridgeStyle,
						calloutTitle: this.settings.calloutTitle,
						includePropertyLabels: false,
					});
					await this.app.vault.create(targetPath, content);
					snapshotEntries.push({
						path: targetPath,
						existedBefore: false,
						previousContent: '',
					});
					created++;
				}
			}

			if (!silent) {
				new Notice(
					`Vault graph sync complete: ${created} created, ${updated} updated.`,
				);
			}
		} finally {
			if (snapshotEntries.length > 0) {
				this.pushRollbackSnapshot('Vault-wide graph sync', snapshotEntries);
			}
			this.syncDepth = Math.max(0, this.syncDepth - 1);
			this.refreshInspectorViews();
		}

		return { updated, created };
	}

	/** Pro: open orphan & broken-property-link audit report modal. */
	async openAuditReport(): Promise<void> {
		if (!isPro()) {
			proNotice('Orphan and broken-property-link audits are a Pro feature.');
			return;
		}
		const notes = await this.collectVaultNotes();
		const bases = await this.collectVaultBases(notes);
		const allVaultPaths = this.app.vault.getFiles().map((f) => f.path);
		const report = runVaultAudit(notes, bases, allVaultPaths);

		new AuditReportModal(
			this.app,
			report,
			async (markdown) => {
				const reportPath = normalizePath('Bases Graph Bridge Audit.md');
				const existing = this.app.vault.getAbstractFileByPath(reportPath);
				if (existing instanceof TFile) {
					await this.app.vault.process(existing, () => markdown);
				} else {
					await this.app.vault.create(reportPath, markdown);
				}
			},
			async () => {
				await this.runSafeCleanup(true);
			},
		).open();
	}

	/** Pro: open confirmation modal before safely stripping all managed bridges. */
	async openSafeCleanupModal(): Promise<void> {
		if (!isPro()) {
			proNotice('One-click safe cleanup is a Pro feature.');
			return;
		}
		const notes = await this.collectVaultNotes();
		const bridgedCount = notes.filter((n) => n.hasBridgeBlock).length;
		if (bridgedCount === 0) {
			new Notice('No managed bridge blocks found in this vault.');
			return;
		}
		new CleanupConfirmModal(
			this.app,
			`Found ${bridgedCount} note(s) containing managed Bases Graph Bridge blocks. Continue with safe cleanup?`,
			async () => {
				await this.runSafeCleanup(false);
			},
		).open();
	}

	/** Pro: safely strips managed bridge blocks and removes bridge-only notes (preserving user content). */
	async runSafeCleanup(orphansOnly: boolean): Promise<{ stripped: number; deleted: number }> {
		if (!isPro()) {
			proNotice('One-click safe cleanup is a Pro feature.');
			return { stripped: 0, deleted: 0 };
		}

		if (this.isSyncing) {
			new Notice('A sync operation is already in progress.');
			return { stripped: 0, deleted: 0 };
		}

		if (this.autoSyncTimer !== null) {
			window.clearTimeout(this.autoSyncTimer);
			this.autoSyncTimer = null;
		}

		this.syncDepth++;
		const snapshotEntries: RollbackSnapshotEntry[] = [];
		let stripped = 0;
		let deleted = 0;

		try {
			const notes = await this.collectVaultNotes();
			const bases = await this.collectVaultBases(notes);
			const basePathsLower = new Set(bases.map((b) => b.path.toLowerCase()));
			const filterCfg = this.getActiveFilterConfig();

			for (const note of notes) {
				if (!note.hasBridgeBlock) continue;
				if (orphansOnly) {
					const isOrphanBase =
						note.bridgeKind === 'base' &&
						(!note.bridgeSource || !basePathsLower.has(note.bridgeSource.toLowerCase()));
					const isOrphanFrontmatter =
						note.bridgeKind === 'frontmatter' && note.propertyLinks.length === 0;
					if (!isOrphanBase && !isOrphanFrontmatter) continue;
				}

				const file = this.app.vault.getAbstractFileByPath(note.path);
				if (!(file instanceof TFile)) continue;

				let shouldTrash = false;
				let snapshotBefore: string | null = null;

				await this.app.vault.process(file, (current) => {
					shouldTrash = false;
					snapshotBefore = null;
					const marker = findBridgeMarker(current);
					if (!marker) return current;
					if (orphansOnly) {
						const stillOrphanBase =
							marker.kind === 'base' &&
							(!marker.source || !basePathsLower.has(marker.source.toLowerCase()));
						const freshLinks = filterPropertyLinks(extractFrontmatterLinks(current), filterCfg);
						const stillOrphanFm = marker.kind === 'frontmatter' && freshLinks.length === 0;
						if (!stillOrphanBase && !stillOrphanFm) return current;
					}
					const res = removeBridgeBlock(current);
					if (!res.removed) return current;
					snapshotBefore = current;
					if (!res.hadUserContent && marker.kind === 'base') {
						shouldTrash = true;
						return current;
					}
					return res.content;
				});

				if (snapshotBefore === null) continue;

				snapshotEntries.push({
					path: file.path,
					existedBefore: true,
					previousContent: snapshotBefore,
				});

				if (shouldTrash) {
					await this.app.fileManager.trashFile(file);
					deleted++;
				} else {
					stripped++;
				}
			}

			new Notice(`Safe cleanup complete: ${stripped} stripped, ${deleted} bridge-only notes trashed.`);
		} finally {
			if (snapshotEntries.length > 0) {
				this.pushRollbackSnapshot('Safe cleanup', snapshotEntries);
			}
			this.syncDepth = Math.max(0, this.syncDepth - 1);
			this.refreshInspectorViews();
		}

		return { stripped, deleted };
	}

	/** Pro: atomically rolls back the last vault sync or cleanup snapshot. */
	async rollbackLastSync(): Promise<boolean> {
		if (!isPro()) {
			proNotice('One-click rollback is a Pro feature.');
			return false;
		}
		if (this.isSyncing) {
			new Notice('A sync operation is already in progress.');
			return false;
		}
		const snapshot = this.rollbackStack.pop();
		if (!snapshot) {
			new Notice('No sync snapshot available to roll back in this session.');
			return false;
		}

		if (this.autoSyncTimer !== null) {
			window.clearTimeout(this.autoSyncTimer);
			this.autoSyncTimer = null;
		}

		this.syncDepth++;
		try {
			for (const entry of [...snapshot.entries].reverse()) {
				const existing = this.app.vault.getAbstractFileByPath(entry.path);
				if (!entry.existedBefore) {
					if (existing instanceof TFile) {
						await this.app.fileManager.trashFile(existing);
					}
				} else if (existing instanceof TFile) {
					await this.app.vault.process(existing, () => entry.previousContent);
				} else {
					await this.ensureFolderExists(entry.path);
					await this.app.vault.create(entry.path, entry.previousContent);
				}
			}
			new Notice(
				`Rolled back "${snapshot.label}" (${snapshot.entries.length} file(s) restored).`,
			);
			return true;
		} finally {
			this.syncDepth = Math.max(0, this.syncDepth - 1);
			this.refreshInspectorViews();
		}
	}

	private pushRollbackSnapshot(label: string, entries: RollbackSnapshotEntry[]): void {
		this.rollbackStack.push({
			id: String(Date.now()),
			timestamp: Date.now(),
			label,
			entries,
		});
		if (this.rollbackStack.length > MAX_ROLLBACK_SNAPSHOTS) {
			this.rollbackStack.shift();
		}
	}

	private scheduleAutoSync(): void {
		if (this.autoSyncTimer !== null) {
			window.clearTimeout(this.autoSyncTimer);
		}
		this.autoSyncTimer = window.setTimeout(() => {
			this.autoSyncTimer = null;
			void this.runVaultWideSync(true);
		}, this.settings.autoSyncDebounceMs);
	}
}

export const NOTEMODS_TIER2_META = { cutoff: '2026-12-04T00:00:00Z', oneTimeTier: 690565, monthlyTier: 690564, oneTimeUsd: 29, monthlyUsd: 9 };
