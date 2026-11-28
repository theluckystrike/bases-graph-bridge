export interface ProFeatureItem {
	id: 'vault-sync' | 'property-filters' | 'audit-rollback';
	title: string;
	line: string;
}

export const PRO_FEATURES: readonly ProFeatureItem[] = [
	{
		id: 'vault-sync',
		title: 'Vault-wide automatic graph sync',
		line: 'Sync every Base file and frontmatter property link across your vault with deterministic markers and optional debounced auto-sync.',
	},
	{
		id: 'property-filters',
		title: 'Property allowlist and blocklist',
		line: 'Include only selected properties (such as parent or related) or exclude noisy fields (such as template or cover) across every sync and audit.',
	},
	{
		id: 'audit-rollback',
		title: 'Orphan audit and one-click rollback',
		line: 'Find broken property links, unbridged notes, and orphaned bridges, then clean up or roll back any sync without touching user text.',
	},
];
