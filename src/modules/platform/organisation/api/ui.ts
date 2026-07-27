/**
 * The module's public React components.
 *
 * Separate from `api/index.ts` so importing the service does not drag React
 * into a server-only path, while keeping the module reachable only through
 * `api/` (CLAUDE.md §2.3 rule 1).
 */
export { OrgTree, type OrgTreeProps } from '@/modules/platform/organisation/ui/org-tree';
export { OrgTreePanel } from '@/modules/platform/organisation/ui/org-tree-panel';
