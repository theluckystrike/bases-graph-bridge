import { ItemView, TFile, type WorkspaceLeaf } from 'obsidian';
import { collectBaseBridgeTargets, evaluateBaseMatches, parseBaseFile } from './base-parser';
import { findBridgeMarker } from './bridge';
import {
	extractFrontmatterLinks,
	filterPropertyLinks,
	parsePropertyNameList,
} from './frontmatter';
import { isPro, proUpgradeUrl } from './pro';
import type BasesGraphBridgePlugin from './main';
import type { PropertyFilterConfig, PropertyLink } from './types';

export const INSPECTOR_VIEW_TYPE = 'bases-graph-bridge-inspector';

export class PropertyLinkInspectorView extends ItemView {
	private readonly plugin: BasesGraphBridgePlugin;
	private unbindPro: (() => void) | null = null;
	private renderCounter = 0;
	private lastRenderedPath: string | null = null;
	private refreshTimer: number | null = null;

	constructor(leaf: WorkspaceLeaf, plugin: BasesGraphBridgePlugin) {
		super(leaf);
		this.plugin = plugin;
	}

	getViewType(): string {
		return INSPECTOR_VIEW_TYPE;
	}

	getDisplayText(): string {
		return 'Property link inspector';
	}

	getIcon(): string {
		return 'git-fork';
	}

	async onOpen(): Promise<void> {
		this.registerEvent(
			this.app.workspace.on('active-leaf-change', (leaf) => {
				// Clicking inside the inspector sidebar focuses this leaf; never wipe DOM mid-click.
				if (leaf === this.leaf) return;
				const active = this.app.workspace.getActiveFile();
				if (active?.path === this.lastRenderedPath) return;
				void this.refresh();
			}),
		);
		this.registerEvent(
			this.app.workspace.on('file-open', (file) => {
				if (file?.path === this.lastRenderedPath) return;
				void this.refresh();
			}),
		);
		this.registerEvent(
			this.app.vault.on('modify', (file) => {
				const active = this.app.workspace.getActiveFile();
				if (active && file.path === active.path) {
					this.scheduleRefresh();
				}
			}),
		);
		this.unbindPro = this.plugin.subscribeProChange(() => {
			void this.refresh();
		});
		await this.refresh();
	}

	onClose(): Promise<void> {
		if (this.refreshTimer !== null) {
			window.clearTimeout(this.refreshTimer);
			this.refreshTimer = null;
		}
		this.unbindPro?.();
		this.unbindPro = null;
		this.lastRenderedPath = null;
		this.contentEl.removeClass('bgb-inspector');
		this.contentEl.removeAttribute('role');
		this.contentEl.removeAttribute('aria-label');
		this.contentEl.empty();
		return Promise.resolve();
	}

	private scheduleRefresh(): void {
		if (this.refreshTimer !== null) {
			window.clearTimeout(this.refreshTimer);
		}
		this.refreshTimer = window.setTimeout(() => {
			this.refreshTimer = null;
			void this.refresh();
		}, 250);
	}

	async refresh(): Promise<void> {
		const token = ++this.renderCounter;
		const container = this.contentEl;
		container.empty();
		container.addClass('bgb-inspector');
		container.setAttr('role', 'region');
		container.setAttr('aria-label', 'Bases graph bridge property link inspector');

		const header = container.createDiv({ cls: 'bgb-inspector-header' });
		header.createEl('h4', { text: 'Bases graph bridge' });

		const activeFile = this.app.workspace.getActiveFile();
		this.lastRenderedPath = activeFile?.path ?? null;
		if (!activeFile) {
			container.createEl('p', {
				cls: 'bgb-empty-state',
				text: 'Open a Markdown note or a .base file to inspect its property links and Graph View bridge status.',
				attr: { role: 'status', 'aria-live': 'polite' },
			});
			this.renderFooterActions(container, null);
			return;
		}

		const fileRow = container.createDiv({ cls: 'bgb-active-file' });
		fileRow.createSpan({ cls: 'bgb-file-badge', text: activeFile.extension.toUpperCase() });
		fileRow.createSpan({ cls: 'bgb-file-name', text: activeFile.path });

		let content: string;
		try {
			content = await this.app.vault.cachedRead(activeFile);
		} catch {
			if (token !== this.renderCounter) return;
			container.createEl('p', {
				cls: 'bgb-empty-state',
				text: 'Unable to read the active file right now. It may have been moved or deleted.',
				attr: { role: 'status', 'aria-live': 'polite' },
			});
			this.renderFooterActions(container, null);
			return;
		}
		if (token !== this.renderCounter) return;

		if (activeFile.extension.toLowerCase() === 'base') {
			await this.renderBaseInspector(container, activeFile, content, token);
		} else if (activeFile.extension.toLowerCase() === 'md') {
			this.renderNoteInspector(container, activeFile, content);
		} else {
			container.createEl('p', {
				cls: 'bgb-empty-state',
				text: 'Property link inspection supports Markdown notes and .base files.',
			});
		}

		if (token !== this.renderCounter) return;
		this.renderFooterActions(container, activeFile);
	}

	private renderNoteInspector(container: HTMLElement, file: TFile, content: string): void {
		const marker = findBridgeMarker(content);

		if (marker?.kind === 'base') {
			const statusEl = container.createDiv({
				cls: 'bgb-status-row',
				attr: { role: 'status', 'aria-live': 'polite' },
			});
			statusEl.createSpan({
				cls: 'bgb-status-pill is-synced',
				text: 'Managed base bridge note',
			});
			const section = container.createDiv({ cls: 'bgb-section' });
			section.createEl('h5', { text: 'Source base file' });
			if (marker.source) {
				this.createAccessibleLink(section, marker.source, marker.source, file.path);
			} else {
				section.createEl('p', {
					cls: 'bgb-empty-state',
					text: 'Source .base path not recorded in marker.',
				});
			}

			const actionBar = container.createDiv({ cls: 'bgb-action-bar' });
			const refreshBaseBtn = actionBar.createEl('button', {
				type: 'button',
				cls: 'mod-cta',
				text: 'Refresh from source base',
				attr: { 'aria-label': 'Refresh managed bridge note from source base file' },
			});
			refreshBaseBtn.addEventListener('click', () => {
				void this.plugin.bridgeActiveNote();
			});
			return;
		}

		const rawLinks = extractFrontmatterLinks(content);
		const filterCfg = this.getActiveFilterConfig();
		const links = filterPropertyLinks(rawLinks, filterCfg);

		const statusEl = container.createDiv({
			cls: 'bgb-status-row',
			attr: { role: 'status', 'aria-live': 'polite' },
		});
		statusEl.createSpan({
			cls: marker ? 'bgb-status-pill is-synced' : 'bgb-status-pill',
			text: marker ? 'Managed bridge present' : 'No bridge block yet',
		});
		if (rawLinks.length !== links.length) {
			statusEl.createSpan({
				cls: 'bgb-filter-note',
				text: `${links.length} of ${rawLinks.length} shown (filtered)`,
			});
		}

		const section = container.createDiv({ cls: 'bgb-section' });
		section.createEl('h5', { text: `Frontmatter property links (${links.length})` });

		if (links.length === 0) {
			section.createEl('p', {
				cls: 'bgb-empty-state',
				text: 'No wikilinks or internal links found in YAML frontmatter.',
			});
		} else {
			this.renderLinkList(section, links, file.path);
		}

		const actionBar = container.createDiv({ cls: 'bgb-action-bar' });
		const bridgeBtn = actionBar.createEl('button', {
			type: 'button',
			cls: 'mod-cta',
			text: marker ? 'Refresh note bridge' : 'Generate note bridge',
		});
		bridgeBtn.addEventListener('click', () => {
			void this.plugin.bridgeActiveNote();
		});
	}

	private async renderBaseInspector(
		container: HTMLElement,
		file: TFile,
		content: string,
		token: number,
	): Promise<void> {
		const parsed = parseBaseFile(content);
		const vaultNotes = await this.plugin.collectVaultNotes();
		if (token !== this.renderCounter) return;

		const matchedPaths = evaluateBaseMatches(parsed, vaultNotes);
		const allTargets = collectBaseBridgeTargets(parsed, matchedPaths);

		const filterSection = container.createDiv({ cls: 'bgb-section' });
		filterSection.createEl('h5', { text: `Base filter targets (${parsed.targets.length})` });

		if (parsed.targets.length === 0) {
			filterSection.createEl('p', {
				cls: 'bgb-empty-state',
				text: 'No explicit link, folder, tag, or property filters detected in this .base file.',
			});
		} else {
			const list = filterSection.createEl('ul', { cls: 'bgb-link-list' });
			for (const t of parsed.targets) {
				const li = list.createEl('li', { cls: 'bgb-link-item' });
				li.createSpan({ cls: 'bgb-prop-tag', text: t.kind });
				if (t.kind === 'link') {
					this.createAccessibleLink(li, t.value, t.value, file.path);
				} else {
					li.createSpan({ cls: 'bgb-filter-val', text: t.value });
				}
			}
		}

		const matchedSection = container.createDiv({ cls: 'bgb-section' });
		matchedSection.createEl('h5', { text: `Bridge targets (${allTargets.length})` });
		if (allTargets.length === 0) {
			matchedSection.createEl('p', {
				cls: 'bgb-empty-state',
				text: 'No matching notes resolved yet.',
			});
		} else {
			const list = matchedSection.createEl('ul', { cls: 'bgb-link-list' });
			for (const target of allTargets) {
				const li = list.createEl('li', { cls: 'bgb-link-item' });
				this.createAccessibleLink(li, target, target, file.path);
			}
		}

		const actionBar = container.createDiv({ cls: 'bgb-action-bar' });
		const genBtn = actionBar.createEl('button', {
			type: 'button',
			cls: 'mod-cta',
			text: 'Generate base link bridge',
		});
		genBtn.addEventListener('click', () => {
			void this.plugin.bridgeSingleBaseFile(file);
		});
	}

	private renderLinkList(
		container: HTMLElement,
		links: readonly PropertyLink[],
		sourcePath: string,
	): void {
		const list = container.createEl('ul', { cls: 'bgb-link-list' });
		for (const link of links) {
			const li = list.createEl('li', { cls: 'bgb-link-item' });
			li.createSpan({ cls: 'bgb-prop-tag', text: link.property });
			const label = link.alias ? `${link.target} (${link.alias})` : link.target;
			const dest = link.subpath ? `${link.target}${link.subpath}` : link.target;
			this.createAccessibleLink(li, label, dest, sourcePath);
		}
	}

	private createAccessibleLink(
		parent: HTMLElement,
		label: string,
		destination: string,
		sourcePath: string,
	): HTMLAnchorElement {
		const a = parent.createEl('a', {
			cls: 'bgb-link-target',
			text: label,
			href: '#',
			attr: {
				'aria-label': `Open ${label}`,
			},
		});
		const openTarget = (evt: Event): void => {
			evt.preventDefault();
			void this.app.workspace.openLinkText(destination, sourcePath);
		};
		a.addEventListener('click', openTarget);
		a.addEventListener('keydown', (evt: KeyboardEvent) => {
			if (evt.key === 'Enter' || evt.key === ' ') {
				openTarget(evt);
			}
		});
		return a;
	}

	private renderFooterActions(container: HTMLElement, _activeFile: TFile | null): void {
		const proSection = container.createDiv({ cls: 'bgb-pro-footer' });
		proSection.createEl('h5', { text: 'Vault actions (pro)' });

		const btns = proSection.createDiv({ cls: 'bgb-action-bar' });
		const syncBtn = btns.createEl('button', {
			type: 'button',
			text: 'Sync vault',
		});
		syncBtn.addEventListener('click', () => {
			void this.plugin.runVaultWideSync();
		});

		const auditBtn = btns.createEl('button', {
			type: 'button',
			text: 'Audit links',
		});
		auditBtn.addEventListener('click', () => {
			void this.plugin.openAuditReport();
		});

		if (!isPro()) {
			const linkRow = proSection.createDiv({ cls: 'bgb-upgrade-row' });
			const link = linkRow.createEl('a', {
				cls: 'bgb-upgrade-link',
				text: 'Upgrade to pro',
				href: proUpgradeUrl('inspector'),
			});
			link.setAttr('target', '_blank');
			link.setAttr('rel', 'noopener noreferrer');
		}
	}

	private getActiveFilterConfig(): PropertyFilterConfig {
		if (!isPro()) {
			return { mode: 'all', allowlist: [], blocklist: [] };
		}
		return {
			mode: this.plugin.settings.propertyFilterMode,
			allowlist: parsePropertyNameList(this.plugin.settings.propertyAllowlist),
			blocklist: parsePropertyNameList(this.plugin.settings.propertyBlocklist),
		};
	}
}
