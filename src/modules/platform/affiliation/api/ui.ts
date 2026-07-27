/**
 * The module's public React components.
 *
 * A separate entry point from `api/index.ts` so that importing the service does
 * not drag React into a server-only path, while still keeping the module
 * reachable only through `api/` (CLAUDE.md §2.3 rule 1).
 */
export {
  AffiliationTimeline,
  AssignmentHistory,
  StatusHistory,
  isoDay,
} from '@/modules/platform/affiliation/ui/affiliation-timeline';
