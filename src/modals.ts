import { FuzzySuggestModal, Modal, Notice, TFile, type App } from 'obsidian';
import { formatAuditMarkdown } from './audit';
import type { AuditReport } from './types';

/** Picker modal to choose a `.base` file for 1-click free link bridge generation. */
export class BasePickerModal extends FuzzySuggestModal<TFile> {
	private readonly baseFiles: TFile[];
	private readonly onChoose: (file: TFile) => void;

	constructor(app: App, baseFiles: TFile[], onChoose: (file: TFile) => void) {
		super(app);
		this.baseFiles = baseFiles;
		this.onChoose = onChoose;
		this.setPlaceholder('Select a .base file to generate or refresh its Graph View link bridge');
	}

	getItems(): TFile[] {
		return this.baseFiles;
	}

	getItemText(item: TFile): string {
		return item.path;
	}

	onChooseItem(item: TFile): void {
		this.onChoose(item);
	}
}

/** Modal displaying the Pro orphan and broken-property-link audit report. */
export class AuditReportModal extends Modal {
	private readonly report: AuditReport;
	private readonly onExport: (markdown: string) => Promise<void>;
	private readonly onCleanup: () => Promise<void>;

	constructor(
		app: App,
		report: AuditReport,
		onExport: (markdown: string) => Promise<void>,
		onCleanup: () => Promise<void>,
	) {
		super(app);
		this.report = report;
		this.onExport = onExport;
		this.onCleanup = onCleanup;
	}

	onOpen(): void {
		const { contentEl, modalEl } = this;
		modalEl.addClass('bgb-audit-modal');
		contentEl.empty();

		contentEl.createEl('h2', { text: 'Property and base link audit' });

		const stats = contentEl.createDiv({
			cls: 'bgb-audit-stats',
			attr: { role: 'status', 'aria-live': 'polite', 'aria-label': 'Audit summary counts' },
		});
		stats.createSpan({
			cls: 'bgb-stat-chip',
			text: `Notes: ${this.report.totalNotesScanned}`,
		});
		stats.createSpan({
			cls: 'bgb-stat-chip',
			text: `Bases: ${this.report.totalBasesScanned}`,
		});
		stats.createSpan({
			cls: 'bgb-stat-chip',
			text: `Broken: ${this.report.brokenLinks.length}`,
		});
		stats.createSpan({
			cls: 'bgb-stat-chip',
			text: `Unbridged: ${this.report.unbridgedNotes.length}`,
		});
		stats.createSpan({
			cls: 'bgb-stat-chip',
			text: `Orphans: ${this.report.orphanedBridges.length}`,
		});

		this.renderSection(
			contentEl,
			`Broken property and Base links (${this.report.brokenLinks.length})`,
			this.report.brokenLinks.map(
				(b) => `${b.sourcePath} [${b.property}] -> [[${b.target}]]`,
			),
		);

		this.renderSection(
			contentEl,
			`Unbridged notes with property links (${this.report.unbridgedNotes.length})`,
			this.report.unbridgedNotes.map(
				(u) => `${u.path} (${u.linkCount} links: ${u.targets.join(', ')})`,
			),
		);

		this.renderSection(
			contentEl,
			`Orphaned bridges (${this.report.orphanedBridges.length})`,
			this.report.orphanedBridges.map((o) =>
				o.reason === 'missing-base'
					? `${o.path} (missing source ${o.source ?? 'unknown'})`
					: `${o.path} (no remaining frontmatter links)`,
			),
		);

		const footer = contentEl.createDiv({ cls: 'bgb-modal-footer' });
		const exportBtn = footer.createEl('button', {
			type: 'button',
			cls: 'mod-cta',
			text: 'Export report note',
		});
		exportBtn.addEventListener('click', () => {
			void this.onExport(formatAuditMarkdown(this.report))
				.then(() => {
					new Notice('Audit report exported.');
					this.close();
				})
				.catch((err: unknown) => {
					new Notice(`Could not export audit report: ${String(err)}`);
				});
		});

		if (this.report.orphanedBridges.length > 0) {
			const cleanBtn = footer.createEl('button', {
				type: 'button',
				text: 'Clean up orphaned bridges',
			});
			cleanBtn.addEventListener('click', () => {
				void this.onCleanup()
					.then(() => this.close())
					.catch((err: unknown) => {
						new Notice(`Cleanup failed: ${String(err)}`);
					});
			});
		}

		const closeBtn = footer.createEl('button', { type: 'button', text: 'Close' });
		closeBtn.addEventListener('click', () => this.close());
	}

	private renderSection(container: HTMLElement, heading: string, rows: string[]): void {
		const sec = container.createDiv({ cls: 'bgb-audit-section' });
		sec.createEl('h4', { text: heading });
		if (rows.length === 0) {
			sec.createEl('p', { cls: 'bgb-empty-state', text: 'None found.' });
			return;
		}
		const ul = sec.createEl('ul', { cls: 'bgb-audit-list' });
		for (const row of rows.slice(0, 50)) {
			ul.createEl('li', { text: row });
		}
		if (rows.length > 50) {
			sec.createEl('p', {
				cls: 'bgb-empty-state',
				text: `And ${rows.length - 50} more. Export the report note to view all rows.`,
			});
		}
	}

	onClose(): void {
		this.contentEl.empty();
	}
}

/** Confirmation modal for 1-click safe cleanup of all managed bridge blocks and bridge-only notes. */
export class CleanupConfirmModal extends Modal {
	private readonly summaryText: string;
	private readonly onConfirm: () => Promise<void>;

	constructor(app: App, summaryText: string, onConfirm: () => Promise<void>) {
		super(app);
		this.summaryText = summaryText;
		this.onConfirm = onConfirm;
	}

	onOpen(): void {
		const { contentEl, modalEl } = this;
		modalEl.addClass('bgb-cleanup-modal');
		modalEl.setAttr('role', 'alertdialog');
		modalEl.setAttr('aria-label', 'Safe cleanup of managed bridges');
		contentEl.empty();
		contentEl.createEl('h2', { text: 'Safe cleanup of managed bridges' });
		contentEl.createEl('p', { text: this.summaryText });
		contentEl.createEl('p', {
			cls: 'bgb-empty-state',
			text: 'Notes with your own text outside the managed markers are never deleted; only the managed bridge block is removed.',
		});

		const footer = contentEl.createDiv({ cls: 'bgb-modal-footer' });
		const confirmBtn = footer.createEl('button', {
			type: 'button',
			cls: 'mod-warning',
			text: 'Run safe cleanup',
			attr: { 'data-action': 'confirm-cleanup' },
		});
		confirmBtn.addEventListener('click', () => {
			void this.onConfirm()
				.then(() => this.close())
				.catch((err: unknown) => {
					new Notice(`Safe cleanup failed: ${String(err)}`);
				});
		});

		const cancelBtn = footer.createEl('button', { type: 'button', text: 'Cancel' });
		cancelBtn.addEventListener('click', () => this.close());
	}

	onClose(): void {
		this.contentEl.empty();
	}
}
