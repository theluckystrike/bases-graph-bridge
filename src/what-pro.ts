import { Modal, type App } from 'obsidian';
import { runVaultAudit } from './audit';
import { collectBaseBridgeTargets, evaluateBaseMatches, parseBaseFile } from './base-parser';
import { renderBridgeBlock } from './bridge';
import {
	extractFrontmatterLinks,
	filterPropertyLinks,
	parsePropertyNameList,
} from './frontmatter';
import { PRO_FEATURES } from './pro-features';
import { PRO_UI, proUpgradeUrl } from './pro';
import type { ProUpgradeSurface, VaultBaseSummary, VaultNoteSummary } from './types';

export interface ProValueCardOptions {
	surface: ProUpgradeSurface;
	isProActive: boolean;
	onOpenDemos?: () => void;
}

const SAMPLE_BASE_YAML = [
	'filters:',
	'  and:',
	'    - file.inFolder("Projects")',
	'    - file.hasLink("[[Q4 Roadmap]]")',
	'views:',
	'  - type: table',
	'    name: Active projects',
].join('\n');

const SAMPLE_NOTES_RAW: ReadonlyArray<{ path: string; basename: string; folder: string; content: string }> = [
	{
		path: 'Projects/API Gateway.md',
		basename: 'API Gateway',
		folder: 'Projects',
		content: [
			'---',
			'parent: "[[Q4 Roadmap]]"',
			'related:',
			'  - "[[Auth Service]]"',
			'  - "[[Missing Spec]]"',
			'template: "[[Project Template]]"',
			'---',
			'# API Gateway',
		].join('\n'),
	},
	{
		path: 'Projects/Auth Service.md',
		basename: 'Auth Service',
		folder: 'Projects',
		content: [
			'---',
			'parent: "[[Q4 Roadmap]]"',
			'---',
			'# Auth Service',
		].join('\n'),
	},
	{
		path: 'Q4 Roadmap.md',
		basename: 'Q4 Roadmap',
		folder: '',
		content: '# Q4 Roadmap\n',
	},
];

function buildSampleVault(): { notes: VaultNoteSummary[]; bases: VaultBaseSummary[] } {
	const notes: VaultNoteSummary[] = SAMPLE_NOTES_RAW.map((item) => ({
		path: item.path,
		basename: item.basename,
		folder: item.folder,
		tags: [],
		frontmatter: {},
		propertyLinks: extractFrontmatterLinks(item.content),
		hasBridgeBlock: false,
	}));

	// Include one orphaned bridge note in the sample vault for the audit demo
	notes.push({
		path: 'Projects/Legacy Sprint Bridge.md',
		basename: 'Legacy Sprint Bridge',
		folder: 'Projects',
		tags: [],
		frontmatter: {},
		propertyLinks: [],
		hasBridgeBlock: true,
		bridgeKind: 'base',
		bridgeSource: 'Projects/Legacy Sprint.base',
	});

	const parsed = parseBaseFile(SAMPLE_BASE_YAML);
	const matched = evaluateBaseMatches(parsed, notes);
	const bases: VaultBaseSummary[] = [
		{
			path: 'Projects/Projects.base',
			basename: 'Projects',
			parsed,
			matchedNotePaths: matched,
		},
	];
	return { notes, bases };
}

/** Renders the shared ProValueCard with clear Free vs Pro value and attributed /pro/go CTA. */
export function renderProValueCard(container: HTMLElement, options: ProValueCardOptions): HTMLElement {
	const card = container.createDiv({ cls: 'bgb-pro-card' });
	const header = card.createDiv({ cls: 'bgb-pro-card-header' });
	header.createSpan({
		cls: 'bgb-pro-badge',
		text: options.isProActive ? 'Pro active' : 'Pro',
	});
	header.createEl('strong', {
		text: options.isProActive
			? 'Vault-wide Bases and property sync unlocked'
			: 'Unlock vault-wide Bases and property graph sync',
	});

	card.createEl('p', { cls: 'bgb-pro-summary', text: PRO_UI.proSummary });

	const list = card.createEl('ul', { cls: 'bgb-pro-list' });
	for (const feature of PRO_FEATURES) {
		const li = list.createEl('li');
		li.createEl('strong', { text: `${feature.title}: ` });
		li.appendText(feature.line);
	}

	if (!options.isProActive) {
		card.createEl('p', {
			cls: 'bgb-pro-price',
			text: `${PRO_UI.priceText}`,
		});
		const actions = card.createDiv({ cls: 'bgb-pro-actions' });
		const cta = actions.createEl('a', {
			cls: 'bgb-pro-cta',
			text: 'Unlock Pro across 278+ NoteMods',
			href: proUpgradeUrl(options.surface),
		});
		cta.setAttr('target', '_blank');
		cta.setAttr('rel', 'noopener noreferrer');

		if (options.onOpenDemos) {
			const demoBtn = actions.createEl('button', {
				type: 'button',
				cls: 'bgb-pro-secondary-btn',
				text: 'Try interactive demos',
			});
			demoBtn.addEventListener('click', () => options.onOpenDemos?.());
		}
	}

	return card;
}

/** Renders the interactive What Pro adds demos in-memory (no vault files touched). */
export function renderWhatProDemos(container: HTMLElement): void {
	const wrapper = container.createDiv({ cls: 'bgb-whatpro-demos' });
	const tabs = wrapper.createDiv({ cls: 'bgb-demo-tabs' });
	const stage = wrapper.createDiv({ cls: 'bgb-demo-stage' });
	const buttons: HTMLButtonElement[] = [];

	const showDemo = (id: 'vault-sync' | 'property-filters' | 'audit-rollback'): void => {
		stage.empty();
		buttons.forEach((btn) => {
			btn.toggleClass('is-active', btn.dataset.demoId === id);
		});

		if (id === 'vault-sync') {
			renderVaultSyncDemo(stage);
		} else if (id === 'property-filters') {
			renderPropertyFilterDemo(stage);
		} else {
			renderAuditDemo(stage);
		}
	};

	for (const feature of PRO_FEATURES) {
		const btn = tabs.createEl('button', {
			type: 'button',
			cls: 'bgb-demo-tab',
			text: feature.title,
		});
		btn.dataset.demoId = feature.id;
		btn.addEventListener('click', () => showDemo(feature.id));
		buttons.push(btn);
	}

	showDemo('vault-sync');
}

function renderVaultSyncDemo(el: HTMLElement): void {
	const { notes, bases } = buildSampleVault();
	const base = bases[0]!;
	const targets = collectBaseBridgeTargets(base.parsed, base.matchedNotePaths);

	el.createEl('p', {
		cls: 'bgb-demo-desc',
		text: 'Compare free single-base bridge generation with pro vault-wide sync on 3 sample notes and 1 base:',
	});

	const bar = el.createDiv({ cls: 'bgb-demo-controls' });
	const freeBtn = bar.createEl('button', { type: 'button', cls: 'bgb-demo-btn', text: 'Free (1 base)' });
	const proBtn = bar.createEl('button', { type: 'button', cls: 'bgb-demo-btn is-active', text: 'Pro (vault-wide)' });
	const pre = el.createEl('pre', { cls: 'bgb-demo-code' });
	const code = pre.createEl('code');

	const update = (mode: 'free' | 'pro'): void => {
		freeBtn.toggleClass('is-active', mode === 'free');
		proBtn.toggleClass('is-active', mode === 'pro');
		if (mode === 'free') {
			const block = renderBridgeBlock(
				targets.map((t) => ({ target: t })),
				{ kind: 'base', source: base.path, style: 'callout', calloutTitle: 'Bases Graph Bridge' },
			);
			code.setText(`# Single Base bridge: Projects/Projects Bridge.md\n${block}`);
			return;
		}
		const noteLines = notes
			.filter((n) => n.propertyLinks.length > 0)
			.map((n) => `  + ${n.path} (${n.propertyLinks.length} frontmatter edges)`);
		code.setText(
			[
				'Vault-wide sync plan (Pro):',
				`  + Projects/Projects Bridge.md (${targets.length} Base edges)`,
				...noteLines,
				'  Snapshot saved -> 1-click safe rollback ready.',
			].join('\n'),
		);
	};

	freeBtn.addEventListener('click', () => update('free'));
	proBtn.addEventListener('click', () => update('pro'));
	update('pro');
}

function renderPropertyFilterDemo(el: HTMLElement): void {
	const sampleNote = SAMPLE_NOTES_RAW[0]!;
	const allLinks = extractFrontmatterLinks(sampleNote.content);

	el.createEl('p', {
		cls: 'bgb-demo-desc',
		text: 'Test property allowlist or blocklist filtering against API Gateway.md (parent, related, template):',
	});

	const controls = el.createDiv({ cls: 'bgb-demo-controls' });
	const modeSelect = controls.createEl('select', { cls: 'bgb-demo-select' });
	modeSelect.createEl('option', { value: 'allowlist', text: 'Allowlist' });
	modeSelect.createEl('option', { value: 'blocklist', text: 'Blocklist' });
	modeSelect.value = 'blocklist';

	const input = controls.createEl('input', {
		type: 'text',
		cls: 'bgb-demo-input',
		value: 'template',
		attr: { 'aria-label': 'Property names to filter' },
	});

	const code = el.createEl('pre', { cls: 'bgb-demo-code' }).createEl('code');

	const update = (): void => {
		const mode = modeSelect.value === 'allowlist' ? 'allowlist' : 'blocklist';
		const names = parsePropertyNameList(input.value);
		const filtered = filterPropertyLinks(allLinks, {
			mode,
			allowlist: mode === 'allowlist' ? names : [],
			blocklist: mode === 'blocklist' ? names : [],
		});
		const lines =
			filtered.length === 0
				? ['(no property links match this filter)']
				: filtered.map((l) => `  ${l.property}: [[${l.target}]]`);
		code.setText(`Mode: ${mode} [${names.join(', ')}]\nKept (${filtered.length}/${allLinks.length}):\n${lines.join('\n')}`);
	};

	modeSelect.addEventListener('change', update);
	input.addEventListener('input', update);
	update();
}

function renderAuditDemo(el: HTMLElement): void {
	const { notes, bases } = buildSampleVault();
	const report = runVaultAudit(notes, bases);

	el.createEl('p', {
		cls: 'bgb-demo-desc',
		text: 'Sample vault audit detecting broken property links, unbridged notes, and orphaned bridges:',
	});

	const code = el.createEl('pre', { cls: 'bgb-demo-code' }).createEl('code');
	code.setText(
		[
			`Broken links (${report.brokenLinks.length}):`,
			...report.brokenLinks.map((b) => `  ! ${b.sourcePath} [${b.property}] -> [[${b.target}]]`),
			`Unbridged notes (${report.unbridgedNotes.length}):`,
			...report.unbridgedNotes.map((u) => `  - ${u.path} (${u.linkCount} links)`),
			`Orphaned bridges (${report.orphanedBridges.length}):`,
			...report.orphanedBridges.map((o) => `  x ${o.path} (${o.reason})`),
		].join('\n'),
	);
}

/** Modal displaying ProValueCard and interactive What Pro adds demos. */
export class WhatProModal extends Modal {
	private readonly isProActive: boolean;

	constructor(app: App, isProActive: boolean) {
		super(app);
		this.isProActive = isProActive;
	}

	onOpen(): void {
		const { contentEl, modalEl } = this;
		modalEl.addClass('bgb-whatpro-modal');
		contentEl.empty();
		contentEl.createEl('h2', { text: 'What pro adds to bases graph bridge' });
		renderProValueCard(contentEl, {
			surface: 'whatpro',
			isProActive: this.isProActive,
		});
		contentEl.createEl('h3', { text: 'Interactive demos (local sample data)' });
		renderWhatProDemos(contentEl);
	}

	onClose(): void {
		this.contentEl.empty();
	}
}
