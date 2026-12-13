# Staff console design and view architecture

This document defines the information architecture, UI grammar rules, shared view primitives, and custom fields mould for the dembrane staff console (`src/features/staff/`).

## Information architecture

Every staff operational surface (accounts, organisations, workspaces, deals, people, partners, support tickets) shares one composable data-view model instead of bespoke per-table filter state:

1. **Saved view tabs (`SavedViewTabs`)**: Built-in presets (`All`, `At risk`, `Renewals`, etc.) sit alongside personal and shared team views stored in `/api/v2/admin/views` (`object_key`). The right edge houses the `Table | Board | Summary` layout switcher (`data-joined`) and `Export CSV`.
2. **Composable filter bar (`FilterBar`)**: A search input (`q`), active filter chips (`Field · Operator · Value`), `+ Filter` typed clause builder, `+ Sort` multi-column sort builder, `Columns` visibility checklist, optional `Group by`, and `Clear`.
3. **Deterministic evaluation (`evaluate.ts`)**: URL search parameters (`q`, `view`, `layout`, `group`, `filters`, `sorts`, `hide`) are synchronised via `useViewUrlState`. `evaluateFiltersAndSort` applies text search, typed operators, custom field lookups, and multi-column sorting identically across `RecordTable`, `KanbanBoard`, footer rollups, and CSV export.
4. **Unified container (`StaffDataView`)**: Wires `SavedViewTabs`, `FilterBar`, and the active layout (`RecordTable`, `KanbanBoard`, or a custom summary slot) over one dataset and column schema.

## Mandatory Objects and Workflows architecture rules (solve for the class, not the instance)

Every route under `section: "objects"` in `navConfig.ts` **must** render its object table with our Notion-inspired `<StaffDataView>` (and its `<RecordTable>`), never a bespoke Mantine `<Table>`:

- **One table system:** Saved views, composable filter chips, multi-column sorting, column visibility, grouping, keyboard navigation (`J`/`K`/`Enter`), density, and CSV export come from `<StaffDataView>` automatically.
- **One field per column:** Every cell holds a single atomic value on one line (never stack title + code, name + email, or date + viewer in the same cell).
- **Unclipped actions:** Action columns declare explicit fixed width with non-shrinking, non-wrapping controls.
- **Workflows unify across objects:** Every `section: "workflows"` route combines cross-object insights/views for one job to be done and embeds `<WorkflowAutomationsSection domain="..." />`.
- **Schemas live in code:** Do not add UI schema-builder routes (`/staff/fields` or `section: "configuration"`); object schemas and automations are defined in code so engineers and AI agents review them in Git PRs.
- **Automated guards:** `src/features/staff/views/recordsTableRule.test.ts` and `node scripts/check-staff-architecture.mjs` enforce these rules automatically in CI.

## Strict UI grammar rules

All code in `src/features/staff/` must pass `node scripts/check-grammar.mjs --scan` with zero findings.

1. **Typography and weights**:
   - DM Sans uses three weights only: `240` (dimmed metadata), `320` (body default), and `600` (`<b>` / `<strong>` emphasis and primary buttons).
   - Never pass the `fw` prop on Mantine components, and never write `fontWeight` values outside `{240, 320, 600}`.
   - Never use `tt="uppercase"`, `textTransform: "uppercase"`, `uppercase` classes, `lts`, or `letterSpacing`. Never use all-caps eyebrows above headings.
   - Use Mantine type scale tokens (`"xs" | "sm" | "md" | "lg" | "xl"`), never pixel font sizes. `Title` `order` uses `2` (page), `4` (card), or `5` (section), never `1` or `3`.
   - Use sentence case for all headings, labels, tabs, and buttons. Never use em dashes in copy or comments; use a comma, colon, parentheses, or two sentences. Always write `dembrane` in lowercase and use British `organis-` spelling.
2. **Corners, borders, and surfaces**:
   - Every surface, input, badge, menu, modal, and table wrapper uses `0px` square corners (`theme.tsx` default). Never pass `radius="sm" | "md" | "lg" | "xl"` or `rounded-*` classes; Mantine's `variant="filled"` button handles its own pill radius automatically.
   - Never nest a bordered `Paper` or `Card` inside another bordered `Paper` or `Card` (`surface-in-surface`). Inside a bordered container, group content with `Box`, `Stack`, `Group`, or hairlines (`borderTop: "1px solid var(--border-subtle)"`).
   - Never place `shadow` on resting surfaces (`Paper`, `Card`, `Box`). Only floating layers (`Popover`, `Menu`, `Modal`, `Tooltip`) carry elevation.
   - Adjacent bordered controls share a single 1px edge via `className="app-joined"` and `data-joined` (`gap={0}`).
   - Dialog and popover action rows align left (`justify="flex-start"`), placing the primary `variant="filled"` button first and the `variant="subtle"` cancel action second. Never use `variant="light"` on `Button` or `ActionIcon`.
3. **Semantic colour roles**:
   - Never write hex literals, `rgb(...)`, or raw palette names (`blue`, `indigo`, `teal`, `yellow`, `orange`, `grape`, `violet`).
   - Restrict component colour props to semantic roles: `primary`, `dimmed`, `gray`, `green`, `red`, and `limeYellow` (internal staff notes and provenance highlights), alongside theme CSS variables (`var(--border-subtle)`, `var(--surface-hover)`, `var(--mantine-color-body)`, `var(--app-tag-lime)`).
4. **Spacing scale**:
   - Every spacing prop (`gap`, `p`, `px`, `py`, `pt`, `pb`, `pl`, `pr`, `m`, `mx`, `my`, `mt`, `mb`) must resolve to `{0, 4, 8, 16, 24, 32}` (`0`, `4` / `"xs"`, `8` / `"sm"`, `16` / `"md"`, `24` / `"lg"`, `32` / `"xl"`).
5. **Icons and accessibility**:
   - Import icons exclusively from `@phosphor-icons/react` with `weight="light"` and `size={16}` (inline/header) or `size={20}` (action controls).
   - Every `<ActionIcon>` must carry an explicit `aria-label`.
6. **React Compiler and TanStack Table v8**:
   - Place `"use no memo";` as the first statement inside any component calling `useReactTable` so table state updates always re-render cells predictably under `babel-plugin-react-compiler`.

## Shared components (`src/features/staff/views/`)

- `types.ts`: Canonical types for columns (`StaffColumnDef<T>`), filter operators (`FilterClause`), sorting (`SortRule`), saved views (`SavedViewPreset`, `SavedViewRecord`), rollups (`AggregationSpec`), Kanban stages (`KanbanStageDef`), and custom fields (`CustomFieldDef`, `CustomFieldValueRecord`).
- `evaluate.ts`: `useViewUrlState`, `evaluateFiltersAndSort`, `computeFooterRollups`, `exportToCsv`, and `downloadCsv`.
- `api.ts`: TanStack Query hooks for `/api/v2/admin/views`, `/api/v2/admin/fields`, `/api/v2/admin/field-values`, `/api/v2/admin/fields/seed-legacy`, and `/api/v2/admin/fields/import`.
- `SavedViewTabs.tsx`: Preset and saved view strip, save-view modal, `Table | Board | Summary` joined switcher, and CSV export trigger.
- `FilterBar.tsx`: Search box, removable `Field · Operator · Value` filter chips, field-to-operator-to-value filter builder popover, multi-sort popover, and column visibility menu.
- `RecordTable.tsx`: TanStack Table v8 grid with sortable headers, optional row selection and bulk action bar, `J`/`K` keyboard focus and `Enter` open, optional `groupBy` section headers, dynamic custom field columns, `tabular-nums` right-aligned numbers, and `Table.Tfoot` aggregations (`Sum`, `Avg`, `Count`).
- `KanbanBoard.tsx`: `@dnd-kit/core` and `@dnd-kit/sortable` stage board over the same filtered rows, displaying stage counts and optional EUR totals in column headers with hairline square cards.
- `CustomFieldsSection.tsx`: Entity inspector and inline editor (`objectKey` + `entityId`) rendering Notion and Attio provenance badges when `external_ref` or `legacy_source` is present.
- `StaffDataView.tsx`: Top-level composition wiring tabs, filter bar, active layout, custom fields, and empty states.

## Custom fields mould

Legacy operational properties from Notion and Attio live in `staff_field_def` (`/api/v2/admin/fields`) and `staff_field_value` (`/api/v2/admin/field-values`) keyed by `(object_key, slug)` and `(field_id, entity_id)`:

- **Idempotent seeding**: `POST /api/v2/admin/fields/seed-legacy` ensures standard mould fields exist for `organisation`, `person`, `deal`, and `partner` while preserving their `legacy_source` (`"notion"` or `"attio"`) and `legacy_property_name`.
- **Provenance visibility**: When a value carries `external_ref` (or its definition carries `legacy_source`), `CustomFieldsSection` surfaces a quiet `Notion` or `Attio` badge next to the field label so staff know where the value originated while editing it inline.
- **First-class table columns**: Active custom fields on an `objectKey` can be appended directly to `RecordTable` and `FilterBar` as typed columns (`text`, `number`, `currency_eur`, `select`, `multiselect`, `boolean`, `date`, `url`, `email`).
