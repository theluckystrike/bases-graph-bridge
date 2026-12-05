import { describe, expect, it } from 'vitest';
import { DEFAULT_SETTINGS, normalizeSettings } from '../src/settings';
import { PRO_UI, SPONSORS, proUpgradeUrl } from '../src/pro';

describe('settings normalization and Pro facade', () => {
	it('normalizes missing and invalid settings safely', () => {
		expect(normalizeSettings(null)).toEqual(DEFAULT_SETTINGS);
		const normalized = normalizeSettings({
			bridgeStyle: 'invalid',
			bridgeFolder: '/Graph Bridges/',
			bridgeSuffix: ' /:*?Bridge ',
			autoSyncDebounceMs: 50,
			propertyFilterMode: 'allowlist',
			propertyAllowlist: 'parent, related',
		});
		expect(normalized.bridgeStyle).toBe('callout');
		expect(normalized.bridgeFolder).toBe('Graph Bridges');
		expect(normalized.bridgeSuffix).toBe(' Bridge');
		expect(normalized.autoSyncDebounceMs).toBe(300);
		expect(normalized.propertyFilterMode).toBe('allowlist');
	});

	it('uses /pro/go attributed URLs with zero hardcoded GitHub Sponsors URLs', () => {
		expect(proUpgradeUrl('settings')).toBe(
			'https://notemods.com/pro/go?p=bases-graph-bridge&s=settings',
		);
		expect(proUpgradeUrl('inspector')).toBe(
			'https://notemods.com/pro/go?p=bases-graph-bridge&s=inspector',
		);
		expect(SPONSORS.minMonthlyUsd).toBe(9);
		expect(SPONSORS.oneTimeUsd).toBe(29);
		expect(SPONSORS.oneTimeMonths).toBe(0);
		expect(PRO_UI.proSummary.length).toBeGreaterThan(20);
	});
});
