import { mkdirSync } from 'node:fs';
import * as path from 'node:path';
import { browser, expect } from '@wdio/globals';
import { obsidianPage } from 'wdio-obsidian-service';
import { pluginId, reloadPlugin } from './load';

const CAPTURE_SHOTS = process.env.CAPTURE_SHOTS === '1';
const DOCS_DIR = path.resolve(process.cwd(), 'docs');

async function maybeShot(filename: string): Promise<void> {
	if (!CAPTURE_SHOTS) return;
	mkdirSync(DOCS_DIR, { recursive: true });
	await browser.pause(300);
	await browser.saveScreenshot(path.join(DOCS_DIR, filename));
}

async function setPro(on: boolean): Promise<void> {
	await browser.executeObsidian(
		async ({ app }, id, value) => {
			interface Pro {
				opts: { http: unknown };
				refreshNow(): Promise<void>;
				signOut(): void;
			}
			const p = (app as unknown as { plugins: { plugins: Record<string, { pro: Pro }> } }).plugins
				.plugins[id]!;
			if (!value) {
				p.pro.signOut();
				return;
			}
			const reply = {
				status: 200,
				json: {
					data: {
						viewer: { login: 'demo-reader' },
						user: {
							sponsorshipForViewerAsSponsor: {
								isActive: true,
								isOneTimePayment: false,
								tier: { name: '$5 a month', monthlyPriceInCents: 500 },
							},
						},
					},
				},
			};
			p.pro.opts.http = () => Promise.resolve(reply);
			app.secretStorage.setSecret(`${id}-github-token`, `gho_${'0'.repeat(36)}`);
			await p.pro.refreshNow();
		},
		pluginId,
		on,
	);
}

describe(`${pluginId} end-to-end tests`, function () {
	it('is enabled and reloads with no console errors', async function () {
		const state = await reloadPlugin(pluginId);
		expect(state).toEqual({ enabled: true, reloaded: true, errors: [] });
	});

	it('inspects frontmatter property links and generates a managed collapsible bridge for a single Base (Free)', async function () {
		await setPro(false);
		await obsidianPage.write('E2E/Q4 Roadmap.md', '# Q4 Roadmap\n');
		await obsidianPage.write(
			'E2E/API Gateway.md',
			[
				'---',
				'parent: "[[Q4 Roadmap]]"',
				'related:',
				'  - "[[Auth Service]]"',
				'---',
				'# API Gateway',
				'',
				'Architecture summary stays untouched.',
			].join('\n'),
		);
		await obsidianPage.write(
			'E2E/Projects.base',
			[
				'filters:',
				'  and:',
				'    - file.inFolder("E2E")',
				'    - file.hasLink("[[Q4 Roadmap]]")',
				'views:',
				'  - type: table',
				'    name: Active projects',
			].join('\n'),
		);

		await obsidianPage.openFile('E2E/API Gateway.md');
		await browser.executeObsidianCommand(`${pluginId}:open-inspector`);
		await browser.$('.bgb-inspector').waitForExist({ timeout: 5000 });

		const inspectorText = await browser.execute(() => {
			return document.querySelector('.bgb-inspector')?.textContent ?? '';
		});
		expect(inspectorText).toContain('Q4 Roadmap');
		expect(inspectorText).toContain('Auth Service');
		await maybeShot('inspector.png');

		// Generate frontmatter bridge in active note
		await browser.executeObsidianCommand(`${pluginId}:bridge-active-note`);
		await browser.waitUntil(
			async () => (await obsidianPage.read('E2E/API Gateway.md')).includes('<!-- bases-graph-bridge:start'),
			{ timeout: 5000, timeoutMsg: 'expected managed bridge block in E2E/API Gateway.md' },
		);
		const bridgedNote = await obsidianPage.read('E2E/API Gateway.md');
		expect(bridgedNote).toContain('> [!note]- Bases Graph Bridge (2 links)');
		expect(bridgedNote).toContain('[[Q4 Roadmap]]');
		expect(bridgedNote).toContain('Architecture summary stays untouched.');

		// Generate single-Base bridge note
		await obsidianPage.openFile('E2E/Projects.base');
		await browser.executeObsidianCommand(`${pluginId}:bridge-single-base`);
		await browser.waitUntil(
			async () => {
				try {
					const content = await obsidianPage.read('E2E/Projects Bridge.md');
					return content.includes('<!-- bases-graph-bridge:start kind="base"');
				} catch {
					return false;
				}
			},
			{ timeout: 6000, timeoutMsg: 'expected E2E/Projects Bridge.md to be generated' },
		);
		const bridgeNote = await obsidianPage.read('E2E/Projects Bridge.md');
		expect(bridgeNote).toContain('[[Q4 Roadmap]]');
		expect(bridgeNote).toContain('[[E2E/API Gateway]]');
		if (CAPTURE_SHOTS) {
			await obsidianPage.openFile('E2E/Projects Bridge.md');
			await maybeShot('base-bridge.png');
		}
	});

	it('runs Pro vault-wide sync, audit modal, and atomic rollback', async function () {
		await setPro(true);
		const origNote = [
			'---',
			'parent: "[[Q4 Roadmap]]"',
			'missing: "[[Does Not Exist]]"',
			'---',
			'# Billing Service',
		].join('\n');
		await obsidianPage.write('E2E/Billing Service.md', origNote);

		await browser.executeObsidianCommand(`${pluginId}:sync-vault-bridges`);
		await browser.waitUntil(
			async () => (await obsidianPage.read('E2E/Billing Service.md')).includes('<!-- bases-graph-bridge:start'),
			{ timeout: 6000, timeoutMsg: 'expected Pro vault sync to bridge E2E/Billing Service.md' },
		);

		await browser.executeObsidianCommand(`${pluginId}:audit-property-links`);
		await browser.$('.modal.bgb-audit-modal').waitForExist({ timeout: 5000 });
		const auditText = await browser.execute(() => {
			return document.querySelector('.modal.bgb-audit-modal')?.textContent ?? '';
		});
		expect(auditText).toContain('Does Not Exist');
		await maybeShot('audit-report.png');
		await browser.execute(() => {
			document.querySelector<HTMLButtonElement>('.modal.bgb-audit-modal .bgb-modal-footer button:last-child')?.click();
		});
		await browser.$('.modal.bgb-audit-modal').waitForExist({ timeout: 5000, reverse: true });

		await browser.executeObsidianCommand(`${pluginId}:rollback-last-sync`);
		await browser.waitUntil(
			async () => (await obsidianPage.read('E2E/Billing Service.md')) === origNote,
			{ timeout: 5000, timeoutMsg: 'expected rollback to restore original Billing Service.md' },
		);

		// Verify safe cleanup strips managed block from user notes and trashes bridge-only companion notes
		await browser.executeObsidianCommand(`${pluginId}:safe-cleanup-bridges`);
		await browser.$('.modal.bgb-cleanup-modal').waitForExist({ timeout: 5000 });
		await browser.execute(() => {
			document
				.querySelector<HTMLButtonElement>('.modal.bgb-cleanup-modal button[data-action="confirm-cleanup"]')
				?.click();
		});
		await browser.$('.modal.bgb-cleanup-modal').waitForExist({ timeout: 5000, reverse: true });

		await browser.waitUntil(
			async () => !(await obsidianPage.read('E2E/API Gateway.md')).includes('<!-- bases-graph-bridge:start'),
			{ timeout: 5000, timeoutMsg: 'expected safe cleanup to strip managed block from E2E/API Gateway.md' },
		);
		const cleanedGateway = await obsidianPage.read('E2E/API Gateway.md');
		expect(cleanedGateway).toContain('Architecture summary stays untouched.');

		// Bridge-only companion note should be trashed
		const bridgeExistsAfterCleanup = await browser.executeObsidian(({ app }) => {
			return Boolean(app.vault.getAbstractFileByPath('E2E/Projects Bridge.md'));
		});
		expect(bridgeExistsAfterCleanup).toBe(false);

		await setPro(false);
	});

	it('opens the settings tab via app.setting.openTabById and renders controls and What Pro adds demos cleanly', async function () {
		const settingsCheck = await browser.executeObsidian(async ({ app }, id) => {
			interface SettingApi {
				open(): void;
				openTabById(tabId: string): void;
				close(): void;
			}
			const setting = (app as unknown as { setting: SettingApi }).setting;
			const errors: string[] = [];
			const originalError = console.error;
			console.error = (...args: unknown[]) => {
				errors.push(args.map(String).join(' '));
				originalError(...args);
			};
			try {
				setting.open();
				setting.openTabById(id);
				await new Promise((r) => setTimeout(r, 350));
				const content = activeDocument.querySelector<HTMLElement>(
					'.modal.mod-settings .vertical-tab-content, .vertical-tab-content',
				);
				const text = content?.textContent ?? '';
				const controls =
					content?.querySelectorAll('input, select, button, .checkbox-container').length ?? 0;
				const proLink = content?.querySelector<HTMLAnchorElement>('a.bgb-pro-cta')?.getAttribute('href') ?? '';
				return {
					hasContent: Boolean(content),
					hasStyleSetting: text.includes('Bridge block style'),
					hasFolderSetting: text.includes('Base bridge note folder'),
					hasFilterSetting: text.includes('Property filter mode'),
					hasWhatPro: text.includes('What Pro adds') && text.includes('Vault-wide automatic graph sync'),
					proLink,
					controlsCount: controls,
					errors,
				};
			} finally {
				console.error = originalError;
				setting.close();
			}
		}, pluginId);

		expect(settingsCheck.hasContent).toBe(true);
		expect(settingsCheck.hasStyleSetting).toBe(true);
		expect(settingsCheck.hasFolderSetting).toBe(true);
		expect(settingsCheck.hasFilterSetting).toBe(true);
		expect(settingsCheck.hasWhatPro).toBe(true);
		expect(settingsCheck.proLink).toBe('https://notemods.com/pro/go?p=bases-graph-bridge&s=settings');
		expect(settingsCheck.controlsCount).toBeGreaterThanOrEqual(6);
		expect(settingsCheck.errors).toEqual([]);

		if (CAPTURE_SHOTS) {
			await browser.executeObsidian(async ({ app }, id) => {
				const setting = (app as unknown as { setting: { open(): void; openTabById(t: string): void } }).setting;
				setting.open();
				setting.openTabById(id);
				await new Promise((r) => setTimeout(r, 350));
			}, pluginId);
			await maybeShot('settings.png');
			await browser.executeObsidian(({ app }) => {
				(app as unknown as { setting: { close(): void } }).setting.close();
			});
		}
	});
});
