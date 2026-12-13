---
title: Views and custom fields
description: How dembrane staff filter, sort, group, switch layouts, save and duplicate personal and shared views, export CSVs, and manage custom fields including Notion and Attio CSV or JSON imports.
audience: staff
---

# Views and custom fields

Every operational directory in the [staff console](./index.md) (such as Organisations, People,
Deals, Quotes, Trainings, Partners, and Support) shares one data-view toolbar. You filter, sort,
group, save views, and export CSVs the same way on every screen.

## Filter, sort, group, and switch layouts

Above the records sit the view tabs on the left and the layout and export controls on the right:

- **Search ("/")**: type in the search box (or press "/" anywhere outside an input to focus it) to
  match across visible fields and custom properties.
- **"+ Filter"**: add one or more filters, each a field, a condition, and a value.
  Active filters show as chips you can remove individually, or reset together with "Clear".
- **"+ Sort"**: add one or more sort rules in priority order (ascending or descending).
- **"Columns"**: show or hide columns, including custom properties.
- **Group by**: group rows by a select, stage, owner, or boolean column where grouping is
  supported.
- **"Table", "Board", and "Summary"**: switch between the sortable table (with footer
  rollups such as sums, averages, and counts), a Kanban board grouped by stage (such as on
  [Deals](./customer-accounts.md#multi-deal-pipeline)), or a summary view where available.
- **"Export CSV"**: download the records matching your current search, filters, and column order as
  a CSV file.

Your current search, filters, sorts, grouping, hidden columns, and layout stay in the page URL, so
copying the address shares the exact view you are looking at.

## Personal and shared saved views

Next to the built-in presets (such as "All"), select "Save view" to save any combination of
filters, sorts, grouping, hidden columns, and layout as a named view:

- **Personal views**: visible only to you.
- **Shared views**: visible to the whole dembrane team on that screen, and manageable on "Fields &
  views" (where a shared view can also be marked as the team default).
- **Duplicate and delete**: duplicate any saved view to spin off your own personal or shared copy
  without changing the original, or delete views you no longer need.

## Custom fields

"Fields & views" under "Configuration" in the staff console (at `/admin/fields`) manages custom
properties across all 10 supported record types: "Organisation", "Person", "Deal", "Quote",
"Partner", "Training", "Practitioner", "Invoice", "Subscription", and "Ticket".

Each custom field has a label, a type ("Text", "Number", "Currency (EUR)", "Boolean", "Date",
"Select", "Multi-select", "URL", or "Email"), and the choices for a select field.

- On any record's detail screen, the **Custom properties** panel lets you view and edit values
  inline. Press Enter or move focus away (or select the save icon) to save a change.
- In directory tables, custom properties appear as filterable, sortable, and exportable columns.

## Notion and Attio imports

To bring over properties from Notion or Attio:

1. On a record's **Custom properties** panel (or on "Fields & views"), select "Seed legacy fields"
   to create the standard legacy fields for that kind of record.
2. On "Fields & views", open the Notion / Attio import dialog, choose "Notion" or "Attio" as the
   provenance source, and upload or paste either a **CSV** or **JSON** export. Missing custom field
   definitions can be created automatically from the imported columns or keys.

A value that came from an import shows a "Notion" or "Attio" badge next to the field.

## Related

- [For staff](./index.md): all sections of the staff console.
- [Customer accounts](./customer-accounts.md): using "Board" and "Table" views on deals and custom properties on organisations and people.
- [Usage, billing and payments](./usage-and-billing-rollup.md): monthly billing tables and CSV exports.
