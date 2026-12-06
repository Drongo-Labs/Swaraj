# Person 3 status — project workspace, activity, approvals

Branch target: `feat/dashboard-p3-workspace-operations`

## Done

### Backend
- [x] `packages/database/migrations/0005-dashboard-operations.sql`
- [x] `apps/api/src/dashboard/operations.ts`
  - `createOperationsStore(pool | null)` (Postgres + memory fallback)
  - `createMemoryOperationsStore()` / `createBearerAuthorizeProject()` fixture
  - `registerOperationsRoutes(app, deps)`
- [x] Wired into `buildApp`: durable `appendActivity` dual-write + approval mirror + route registration
- [x] Isolated tests: `apps/api/test/dashboard-operations.test.mjs` (4/4)

### Frontend
- [x] URL workspace `/projects/:slug/:section` (`rules` | `history` | `activity` | `approvals` | `settings`)
- [x] Project switcher, section tabs, mock/live env pill, unsaved navigation prompt hook for P1
- [x] Activity feed: filters, pagination, decision detail, revision link → history `?hash=`
- [x] Approvals inbox: pending count, review, approve/reject (owner token), concurrency errors surfaced
- [x] Settings: project setup + Base limits via scoped `OwnerView`
- [x] Fixture `RulesPanel` + `HistoryPanel` until P1/P2 land
- [x] Workspace styles + 390px-friendly sticky actions
- [x] `apps/web` path helper tests (2/2); typecheck clean

## Fixtures / hand-off

| Seam | Status |
| --- | --- |
| P1 `RulesPanel` | Fixture in `apps/web/src/panels/RulesPanel.tsx` — swap when P1 exports from `ProjectsView` |
| P2 `HistoryPanel` | Fixture in `apps/web/src/HistoryPanel.tsx` — keep export path |
| P2 `authorizeProject` | Interim bearer helper; replace at release |
| P2 mandate workspace response | Shell does not yet show active revision chip (needs P2 GET mandate) |

## Acceptance mapped

| Criterion | Notes |
| --- | --- |
| Switching projects scopes views | Switcher + per-slug fetches for activity/approvals/settings |
| Find decision, handle approval, inspect receipt | Activity detail + approvals inbox + receipt id / policy hash links |
| Desktop + mobile | Responsive ops layout + sticky approve/reject |

## Verify locally

```sh
pnpm --filter @swaraj/api build
pnpm --filter @swaraj/api exec node --test test/dashboard-operations.test.mjs
pnpm --filter @swaraj/web test
pnpm --filter @swaraj/web typecheck
# then: pnpm dev:api + pnpm --filter @swaraj/web dev → /projects
```
