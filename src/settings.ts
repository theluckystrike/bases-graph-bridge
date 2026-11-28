import {
	PluginSettingTab,
	type App,
	type Setting,
	type SettingDefinitionItem,
	type SettingGroupItem,
} from 'obsidian';
import { sponsorsSettingItems } from './license/github-obsidian';
import type BasesGraphBridgePlugin from './main';
import { PRO_UI } from './pro';
import type { BasesGraphBridgeSettings, BridgeStyle, PropertyFilterMode } from './types';
import { renderProValueCard, renderWhatProDemos } from './what-pro';

export const DEFAULT_SETTINGS: BasesGraphBridgeSettings = {
	bridgeStyle: 'callout',
	bridgeFolder: '',
	bridgeSuffix: ' Bridge',
	calloutTitle: 'Bases Graph Bridge',
	includePropertyLabels: true,
	autoSyncEnabled: false,
	autoSyncDebounceMs: 1500,
	propertyFilterMode: 'all',
	propertyAllowlist: 'parent, related, project',
	propertyBlocklist: 'template, cover',
};

function clampNumber(value: unknown, fallback: number, min: number, max: number): number {
	const num =
		typeof value === 'number'
			? value
			: typeof value === 'string' && value.trim().length > 0
				? Number(value)
				: fallback;
	if (!Number.isFinite(num)) return fallback;
	return Math.max(min, Math.min(max, Math.round(num)));
}

/** Fills gaps and drops bad values from saved data, so old or hand-edited data.json never breaks the plugin. */
export function normalizeSettings(saved: unknown): BasesGraphBridgeSettings {
	const s =
		saved && typeof saved === 'object' && !Array.isArray(saved)
			? (saved as Record<string, unknown>)
			: {};

	const bridgeStyle: BridgeStyle =
		s.bridgeStyle === 'compact' || s.bridgeStyle === 'callout'
			? s.bridgeStyle
			: DEFAULT_SETTINGS.bridgeStyle;

	const propertyFilterMode: PropertyFilterMode =
		s.propertyFilterMode === 'allowlist' ||
		s.propertyFilterMode === 'blocklist' ||
		s.propertyFilterMode === 'all'
			? s.propertyFilterMode
			: DEFAULT_SETTINGS.propertyFilterMode;

	const rawSuffix =
		typeof s.bridgeSuffix === 'string'
			? s.bridgeSuffix.replace(/[/\\:*?"<>|]/g, '').trimEnd()
			: DEFAULT_SETTINGS.bridgeSuffix;

	return {
		bridgeStyle,
		bridgeFolder:
			typeof s.bridgeFolder === 'string'
				? s.bridgeFolder.trim().replace(/^\/+|\/+$/g, '')
				: DEFAULT_SETTINGS.bridgeFolder,
		bridgeSuffix: rawSuffix.length > 0 ? rawSuffix : DEFAULT_SETTINGS.bridgeSuffix,
		calloutTitle:
			typeof s.calloutTitle === 'string' && s.calloutTitle.trim().length > 0
				? s.calloutTitle.trim()
				: DEFAULT_SETTINGS.calloutTitle,
		includePropertyLabels:
			typeof s.includePropertyLabels === 'boolean'
				? s.includePropertyLabels
				: DEFAULT_SETTINGS.includePropertyLabels,
		autoSyncEnabled:
			typeof s.autoSyncEnabled === 'boolean'
				? s.autoSyncEnabled
				: DEFAULT_SETTINGS.autoSyncEnabled,
		autoSyncDebounceMs: clampNumber(
			s.autoSyncDebounceMs,
			DEFAULT_SETTINGS.autoSyncDebounceMs,
			300,
			15000,
		),
		propertyFilterMode,
		propertyAllowlist:
			typeof s.propertyAllowlist === 'string'
				? s.propertyAllowlist
				: DEFAULT_SETTINGS.propertyAllowlist,
		propertyBlocklist:
			typeof s.propertyBlocklist === 'string'
				? s.propertyBlocklist
				: DEFAULT_SETTINGS.propertyBlocklist,
	};
}

export class BasesGraphBridgeSettingTab extends PluginSettingTab {
	declare plugin: BasesGraphBridgePlugin;

	constructor(app: App, plugin: BasesGraphBridgePlugin) {
		super(app, plugin);
		this.plugin = plugin;
	}

	getSettingDefinitions(): SettingDefinitionItem[] {
		const p = this.plugin;

		const proItems: SettingGroupItem[] = [
			{
				name: 'Auto-sync vault on changes',
				desc: 'Automatically refresh managed bridge blocks when notes or .base files change (Pro).',
				control: {
					type: 'toggle',
					key: 'autoSyncEnabled',
					defaultValue: DEFAULT_SETTINGS.autoSyncEnabled,
				},
			},
			{
				name: 'Property filter mode',
				desc: 'Choose whether to bridge all frontmatter properties, only an allowlist, or exclude a blocklist (Pro).',
				control: {
					type: 'dropdown',
					key: 'propertyFilterMode',
					defaultValue: DEFAULT_SETTINGS.propertyFilterMode,
					options: {
						all: 'All properties',
						allowlist: 'Allowlist only',
						blocklist: 'Exclude blocklist',
					},
				},
			},
			{
				name: 'Property allowlist',
				desc: 'Comma-separated frontmatter property names to include when allowlist mode is active (Pro).',
				control: {
					type: 'text',
					key: 'propertyAllowlist',
					defaultValue: DEFAULT_SETTINGS.propertyAllowlist,
					placeholder: 'parent, related, project',
				},
			},
			{
				name: 'Property blocklist',
				desc: 'Comma-separated frontmatter property names to skip when blocklist mode is active (Pro).',
				control: {
					type: 'text',
					key: 'propertyBlocklist',
					defaultValue: DEFAULT_SETTINGS.propertyBlocklist,
					placeholder: 'template, cover',
				},
			},
			{
				name: 'Rollback last sync',
				desc: `Restore notes and bridge files from the latest sync snapshot (${p.getRollbackCount()} available in this session, Pro).`,
				action: () => {
					void p.rollbackLastSync();
				},
			},
		];

		const items: SettingDefinitionItem[] = [
			{
				name: 'Bridge block style',
				desc: 'Choose a collapsible callout (recommended for clean reading view) or a compact inline link list.',
				control: {
					type: 'dropdown',
					key: 'bridgeStyle',
					defaultValue: DEFAULT_SETTINGS.bridgeStyle,
					options: {
						callout: 'Collapsible callout',
						compact: 'Compact link line',
					},
				},
			},
			{
				name: 'Base bridge note folder',
				desc: 'Optional vault folder for companion Base bridge notes. Leave empty to save beside each .base file.',
				control: {
					type: 'text',
					key: 'bridgeFolder',
					defaultValue: DEFAULT_SETTINGS.bridgeFolder,
					placeholder: 'Graph Bridges',
				},
			},
			{
				name: 'Base bridge note suffix',
				desc: 'Suffix appended to a .base file name when creating its companion bridge note.',
				control: {
					type: 'text',
					key: 'bridgeSuffix',
					defaultValue: DEFAULT_SETTINGS.bridgeSuffix,
					placeholder: ' Bridge',
				},
			},
			{
				name: 'Callout title',
				desc: 'Heading shown on the collapsed bridge callout.',
				control: {
					type: 'text',
					key: 'calloutTitle',
					defaultValue: DEFAULT_SETTINGS.calloutTitle,
					placeholder: 'Bases Graph Bridge',
				},
			},
			{
				name: 'Show property labels',
				desc: 'Include the source frontmatter property name beside each bridged wikilink.',
				control: {
					type: 'toggle',
					key: 'includePropertyLabels',
					defaultValue: DEFAULT_SETTINGS.includePropertyLabels,
				},
			},
			{
				type: 'group',
				heading: 'Vault-wide sync, filters, and rollback (Pro)',
				items: proItems,
			},
			{
				type: 'group',
				heading: 'What Pro adds',
				items: [
					{
						name: 'Pro overview and interactive demos',
						render: (setting: Setting) => {
							setting.settingEl.addClass('bgb-whatpro-setting');
							setting.infoEl.empty();
							setting.controlEl.empty();
							const box = setting.settingEl.createDiv({ cls: 'bgb-whatpro-settings-box' });
							renderProValueCard(box, {
								surface: 'settings',
								isProActive: p.isProActive(),
								onOpenDemos: () => p.openWhatProModal(),
							});
							renderWhatProDemos(box);
						},
					},
				],
			},
		];

		if (p.pro) {
			items.push(...sponsorsSettingItems(p.pro, PRO_UI));
		}

		return items;
	}

	getControlValue(key: string): unknown {
		const s = this.plugin.settings;
		if (key === 'bridgeStyle') return s.bridgeStyle;
		if (key === 'bridgeFolder') return s.bridgeFolder;
		if (key === 'bridgeSuffix') return s.bridgeSuffix;
		if (key === 'calloutTitle') return s.calloutTitle;
		if (key === 'includePropertyLabels') return s.includePropertyLabels;
		if (key === 'autoSyncEnabled') return s.autoSyncEnabled;
		if (key === 'propertyFilterMode') return s.propertyFilterMode;
		if (key === 'propertyAllowlist') return s.propertyAllowlist;
		if (key === 'propertyBlocklist') return s.propertyBlocklist;
		return undefined;
	}

	async setControlValue(key: string, value: unknown): Promise<void> {
		await this.plugin.updateSetting(key, value);
	}
}
