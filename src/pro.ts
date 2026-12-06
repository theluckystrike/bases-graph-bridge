// Pro through GitHub Sponsors. product.yaml pro: holds the same values; fx check compares them.
// Every Pro check in the plugin calls isPro(); views redraw through onProChange().
import { Notice } from 'obsidian';
import type { SponsorsConfig, SponsorsManager } from './license/index';
import type { ProUpgradeSurface } from './types';

export const SPONSORS: SponsorsConfig = {
	clientId: 'Ov23lic5UPGPZqhBlBGg',
	sponsorLogin: 'theluckystrike',
	minMonthlyUsd: 9,
	oneTimeUsd: 29,
	oneTimeMonths: 0,
	scope: 'read:user',
};

export const PRO_UI = {
	proSummary:
		'Pro adds vault-wide automatic Base and property-link graph sync, custom property allowlists and blocklists, orphan and broken-property-link audits, and one-click rollback.',
	priceText:
		'Sponsor $29 once for lifetime Pro or $9/mo (cancel anytime) across 278+ NoteMods plugins. When you have paid $29 in total, Pro stays on.',
};

/** Returns the attributed NoteMods Pro landing link for the given UI surface. */
export function proUpgradeUrl(surface: ProUpgradeSurface): string {
	return `https://notemods.com/pro/go?p=bases-graph-bridge&s=${surface}`;
}

type Listener = () => void;

let manager: SponsorsManager | null = null;
let unbind: (() => void) | null = null;
let whatProOpener: (() => void) | null = null;
const listeners = new Set<Listener>();

export function bindPro(pro: SponsorsManager | null): void {
	unbind?.();
	unbind = null;
	manager = pro;
	if (pro) {
		unbind = pro.onChange(() => {
			for (const cb of [...listeners]) cb();
		});
	}
}

export function resetPro(): void {
	unbind?.();
	unbind = null;
	manager = null;
	whatProOpener = null;
	listeners.clear();
}

export function isPro(): boolean {
	return manager?.isPro() ?? false;
}

export function onProChange(cb: Listener): () => void {
	listeners.add(cb);
	return () => {
		listeners.delete(cb);
	};
}

export function bindWhatPro(open: (() => void) | null): void {
	whatProOpener = open;
}

export function openWhatProFromNotice(): void {
	whatProOpener?.();
}

export function proNotice(lead: string): Notice {
	const frag = createFragment((f) => {
		f.createDiv({ text: `${lead} Unlock with pro.` });
		const actions = f.createDiv({ cls: 'bgb-notice-actions' });
		const upgradeLink = actions.createEl('a', {
			text: 'Upgrade to pro',
			href: proUpgradeUrl('notice'),
			cls: 'bgb-notice-link',
		});
		upgradeLink.setAttr('target', '_blank');
		upgradeLink.setAttr('rel', 'noopener noreferrer');

		if (whatProOpener) {
			actions.createSpan({ text: ' · ' });
			const demoBtn = actions.createEl('button', {
				type: 'button',
				text: 'What pro adds',
				cls: 'bgb-notice-btn',
			});
			demoBtn.addEventListener('click', () => {
				whatProOpener?.();
			});
		}
	});
	return new Notice(frag, 7000);
}
