import { describe, expect, it } from 'vitest';
import { DEFAULT_SETTINGS, normalizeSettings } from '../src/settings';
import { PRO_UI, SPONSORS, proUpgradeUrl } from '../src/pro';
import {
	PRO_MONTHLY_CHECKOUT_URL_V2,
	PRO_SPONSOR_CHECKOUT_URL_V2,
	TIER2_CUTOFF_MS,
	monthlySponsorUrl,
	sponsorUrl,
} from '../src/license/github';
import { PRO_VALUE_HEADLINE } from '../src/license/pro-value-card';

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
		expect(PRO_UI.priceText).toContain('$29');
		expect(PRO_UI.priceText).toContain('$9/mo');
		expect(PRO_UI.priceText).toContain('cancel anytime');
		expect(PRO_UI.priceText).toContain('278+ NoteMods');
	});

	it('exposes dual $29 lifetime and $9/mo monthly checkout URLs with TIER2_CUTOFF_MS and 278+ NoteMods copy', () => {
		expect(TIER2_CUTOFF_MS).toBe(Date.parse('2026-12-04T00:00:00Z'));
		expect(PRO_SPONSOR_CHECKOUT_URL_V2).toContain('tier_id=690565&frequency=one-time');
		expect(PRO_MONTHLY_CHECKOUT_URL_V2).toContain('tier_id=690564&frequency=recurring');
		expect(sponsorUrl({ ...SPONSORS, source: 'bases-graph-bridge' }, 'all')).toContain(
			'tier_id=690565&frequency=one-time',
		);
		expect(monthlySponsorUrl({ ...SPONSORS, source: 'bases-graph-bridge' }, 'all')).toContain(
			'tier_id=690564&frequency=recurring',
		);
		expect(PRO_VALUE_HEADLINE).toContain('278+ NoteMods');
	});
});
