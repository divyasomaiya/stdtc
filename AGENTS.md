# AGENTS.md — DTC-SilverTouch

## 1. Project Identity

- **Project Name:** DTC-SilverTouch (DTC-ST)
- **Purpose:** Personal Expense, Company Advance & Reimbursement Tracker
- **Maintainer:** divyasomaiya
- **Repository:** https://github.com/divyasomaiya/stdtc/
- **Live Website:** https://dtcst.clickworthybydtc.in/
- **Hosting:** GitHub Pages
- **DNS Management:** Cloudflare
- **Production Branch:** main
- **Current Application Version:** 1.1.0, with subsequent incremental enhancements.

This document provides permanent project context, technical requirements, business rules, development preferences and data-protection instructions for AI coding agents and future maintainers.

Read the latest source code before implementing any changes.

## 2. Project Purpose

DTC-SilverTouch is a lightweight personal financial tracker for business expenses paid by the user on behalf of companies.

The application manages:

- Expenses paid using personal money.
- Reimbursements received from accountants.
- Outstanding reimbursements.
- Company advances reserved for specific purposes.
- Partial reimbursements.
- Advance-funded expenses.
- Reimbursements received through salary adjustments.
- Optional payment proof screenshots.
- Accountant reports.
- JSON backups and restoration.

The application is not intended to become a full accounting, payroll, ERP or banking platform.

## 3. Mandatory Development Preferences

- Preserve the existing application instead of rebuilding it unnecessarily.
- Make targeted changes to the requested feature.
- Do not remove existing working functionality.
- Maintain the existing professional navy-blue and white interface unless a redesign is requested.
- Keep the application lightweight, fast and mobile-friendly.
- Avoid unnecessary frameworks, dependencies and additional files.
- Prioritize financial accuracy and data preservation over visual improvements.
- Explain important changes and potential risks before modifying financial logic.
- When providing manual code changes, include the exact existing code to search for, its approximate line number, and the replacement or insertion code.
- Prefer complete ready-to-use files when multiple complicated edits are required.
- Never claim a feature has been tested if it has only been reviewed or generated.

## 4. Repository Structure

The repository contains or is intended to contain:

```text
stdtc/
├── index.html
├── CNAME
├── README.md
├── AGENTS.md
├── CHANGELOG.md
├── SECURITY.md
├── .gitignore
├── .nojekyll
└── docs/
    ├── DEPLOYMENT.md
    └── TESTING.md
```

Read the relevant documentation and current repository contents before making changes.

`index.html` contains the complete application, including HTML, CSS, JavaScript, financial calculations, database operations, reports and backup functionality.

Do not introduce a complicated folder structure merely for organizational purposes.

## 5. Technical Architecture

The application uses:

- HTML5
- CSS3
- Vanilla JavaScript
- Browser IndexedDB
- Client-side financial calculations
- JSON backup and restore
- CSV report generation
- Browser-based PDF printing

The application does not currently require:

- React
- Node.js
- npm
- Firebase
- External APIs
- Backend servers
- External CDNs
- Paid hosting services

Maintain the single-file architecture wherever practical.

The locally downloaded HTML file should support core offline functionality where browser storage is available.

Do not assume that the hosted website can always reload offline. Reliable offline loading of the hosted website would require an appropriate caching or service-worker implementation.

## 6. Critical Database Instructions

The existing IndexedDB configuration must be preserved:

```javascript
const DB_NAME = "DTC_SilverTouch_DB";
const DB_VERSION = 1;
```

Additional storage identifiers:

- Object store: `app_data`
- Main state key: `MAIN_STATE`

Do not rename, delete, clear or reset the database during routine updates.

Do not change the database version without a genuine migration requirement.

Important existing database functions include:

- `openDatabase()`
- `loadStateFromDB()`
- `persistStateToDB()`

Always ensure that database writes complete successfully before displaying a successful save notification.

If a write fails:

- Preserve the previously saved financial records.
- Preserve unsaved form inputs where possible.
- Display a clear error message.
- Allow the user to retry.
- Never falsely report successful persistence.

Prevent accidental duplicate transactions caused by repeated Save clicks.

## 7. Financial Calculation Rules

All monetary values must be stored and calculated in integer paise.

```text
₹1 = 100 paise
```

Do not use floating-point rupee calculations for internal accounting.

### Personal Expenses

Expenses paid personally create a reimbursement claim.

### Company Advance Expenses

Expenses funded using a company advance reduce the corresponding reserved advance balance.

They must not create a personal reimbursement claim for the advance-funded portion.

### Partial Funding

An expense may be partly funded by company advances and partly by personal money.

Only the personally funded portion is eligible for reimbursement.

### Reimbursements

Money received can be allocated to one or more existing expenses.

Support both full and partial reimbursement.

Never allow an expense to be reimbursed beyond its eligible outstanding amount.

### Company Advances

Advance funds must remain isolated by:

- Company
- Reserved purpose

For example:

`SilverTouch — Delhivery Only`

A Delhivery advance must not automatically pay for a Jio recharge or an unrelated company's expenses.

Advance reassignment must be explicit and validated.

### Salary Adjustment

Salary Adjustment is a reimbursement payment method.

Record only the reimbursement amount included in the salary payment, not the user's entire salary.

### Editing and Deleting

Editing or deleting expenses, receipts or advance transfers must not create:

- Negative advance balances.
- Over-reimbursed expenses.
- Broken transaction references.
- Duplicate allocations.
- Invalid historical balances.

Do not silently rewrite historical transactions to resolve inconsistencies.

### Historical Reports

Reports must calculate balances accurately as of the selected end date.

Future reimbursements must not appear in historical closing balances.

### Important Calculation Functions

Inspect and preserve the existing behavior of:

- `getExpenseSettlementDetails()`
- `computeAdvanceBuckets()`
- `computeReportData()`
- `saveExpenseForm()`
- `saveReceiptForm()`
- `saveReassignAdvance()`

Use the existing calculation engine rather than creating competing financial formulas.

## 8. Mandatory Financial Regression Example

Use the following synthetic scenario when testing financial changes.

| Transaction | Amount |
|---|---:|
| Delhivery expense paid personally | ₹500 |
| Money received | ₹1,500 |
| Reimbursement allocated to Delhivery | ₹500 |
| Reserved Delhivery advance | ₹1,000 |
| Jio expense paid personally | ₹200 |
| Delhivery expense paid from advance | ₹300 |

Expected results:

- Total expenses: ₹1,000
- Total money received: ₹1,500
- Pending reimbursement: ₹200
- Available Delhivery advance: ₹700

If another ₹200 is received through Salary Adjustment and allocated to the Jio expense:

- Total money received: ₹1,700
- Pending reimbursement: ₹0
- Available Delhivery advance: ₹700

These calculations must remain correct after future updates.

## 9. JSON Backup Compatibility

Backward compatibility is mandatory.

The application must continue supporting backups exported from V1.0 and V1.1.

The existing backup envelope contains:

```json
{
  "appName": "DTC-SilverTouch",
  "backupFormatVersion": 1,
  "appVersion": "1.1.0",
  "exportedAt": "ISO timestamp",
  "data": {
    "companies": [],
    "expenses": [],
    "receipts": [],
    "transfers": [],
    "attachments": []
  }
}
```

This illustrates the envelope structure. Inspect the current validation code for the complete nested schema.

Preserve:

- Transaction IDs.
- Integer-paise amounts.
- Expense and receipt timestamps.
- Reimbursement allocations.
- Company names.
- Advance purposes.
- Transfer records.
- Screenshot attachments.
- Attachment references.

New optional fields must have backward-compatible defaults.

For example:

```javascript
categoryDetail: ""
```

Do not require the user to manually re-enter previous transactions after an upgrade.

Do not change `backupFormatVersion: 1` unless a genuine schema migration is required and explicitly approved.

### Restore Safety

Before restoring a backup:

1. Parse and validate the file.
2. Display a preview of records and totals.
3. Warn that restoration replaces the current dataset.
4. Offer a backup of existing records.
5. Require confirmation.
6. Complete the database write before announcing success.

The existing restore system replaces records rather than merging multiple device datasets.

Failed restoration must not destroy existing data.

## 10. Backup Filename Convention

The maintainer specifically requested timestamped backup filenames to avoid confusing browser-generated duplicate suffixes such as `(1)` and `(2)`.

Current format:

```text
DTC-ST-₹-DD-MM-YY-HH-MM-SS.json
```

Example:

```text
DTC-ST-₹-25-11-26-13-50-45.json
```

Requirements:

- Use local date and time.
- Use 24-hour time.
- Include seconds.
- Use hyphens instead of colons for Windows compatibility.
- Preserve the rupee symbol in the filename.
- Preserve the `.json` extension.
- Keep the internal `exportedAt` ISO timestamp.

This naming convention must not affect backup contents or restoration compatibility.

Two exports within the same second may still receive a duplicate filename suffix. Do not claim absolute filename uniqueness.

The relevant function is:

`downloadFullBackup()`

## 11. Dashboard Quick Views

The dashboard contains four main summary cards:

1. Total Expenses
2. Total Money Received
3. Pending Reimbursement
4. Available Company Advance

The cards were upgraded to support clickable transaction quick views.

### Expected Behavior

**Total Expenses**

Display expense transactions only.

**Total Money Received**

Display received-payment transactions only.

**Pending Reimbursement**

Display expenses with an outstanding reimbursement balance greater than zero, including partially reimbursed expenses.

Use the existing settlement calculation:

```javascript
getExpenseSettlementDetails(expense, appState.receipts).pendingPaise
```

**Available Company Advance**

Display advance-related transactions, including:

- Received payments containing advance allocations.
- Expenses funded using advances.
- Advance reassignments.
- Historical activity for depleted advance buckets.

Advance-related transaction amounts do not necessarily equal the remaining available advance balance.

### Interaction Requirements

- Highlight the selected card.
- Scroll to the transaction history.
- Display the relevant filtered transactions.
- Clicking the same card again clears the quick view.
- Reset Filters clears the quick view.
- Manual search and filters must behave predictably.
- Keep the four dashboard totals unchanged while filtering.
- Support desktop, mobile and keyboard interaction.

The current implementation wraps `renderDashboard()` and filters rendered transaction rows using `.tx-id`.

If improving this implementation, consider filtering the existing unified transaction list directly rather than relying on rendered rows.

Do not change financial calculations to implement a visual filter.

### Existing Implementation Reference

Commit:

`623e9183cef79c8996cc9ecde068d17cf0dc94f0`

https://github.com/divyasomaiya/stdtc/commit/623e9183cef79c8996cc9ecde068d17cf0dc94f0

The source placement was verified. Full live-browser regression testing was not independently established during handover.

Test empty results, manual filters, repeated clicks and transaction edits while filtering.

## 12. Mobile and UI Requirements

The original V1.0 application had modal scrolling problems.

V1.1 introduced responsive modal improvements.

Do not reintroduce these problems.

For Add Expense, Record Money Received and other dialogs:

- Keep Save and Cancel accessible.
- Allow internal form scrolling.
- Prevent unwanted background scrolling.
- Support small laptop and mobile screens.
- Preserve unsaved form data where possible.
- Support nested dialogs.
- Maintain usable touch targets.
- Avoid unwanted horizontal page overflow.

The user should not need to reduce browser zoom to access important controls.

Test at approximately:

- 320px
- 360px
- 375px
- 390px
- 430px
- 768px
- 1024px
- 1366px

## 13. Expense Categories

Preserve the existing expense categories and company management functionality.

When selecting Other, display:

**Specify Other Category (Optional)**

Store the additional information in:

```javascript
categoryDetail
```

Display the detail in transaction history, edit forms, reports, CSV exports and backups.

Do not require this field for older records or when the user leaves it blank.

## 14. Accountant Reports and Exports

Preserve all existing reporting functionality.

### Compact A4 Portrait

A readable accountant statement containing expenses, reimbursements, advances and closing balances.

### Detailed A4 Landscape

A comprehensive transaction ledger with additional transaction details.

### Print / Save as PDF

The existing PDF functionality uses browser printing.

Do not describe it as a direct PDF download unless actual PDF-generation functionality has been implemented.

Ensure reports are not clipped when printed in the intended orientation.

### Excel Export

The current Excel export produces an Excel-compatible CSV file, not a native XLSX workbook.

Preserve numeric monetary values and UTF-8 compatibility.

### WhatsApp Summary

Preserve the existing plain-text accountant summary functionality.

All report formats must use consistent financial calculations.

## 15. Screenshot Attachments

Preserve optional payment proof screenshots.

Supported formats include JPG, PNG and WebP, with a documented limit of 3 MB per attachment.

Screenshots are stored locally and included in full JSON backups.

Do not upload private screenshots to GitHub or external services.

Do not include screenshots in accountant print reports by default.

## 16. Privacy and Data Security

This is a browser-local financial application.

GitHub Pages hosts application files, not the user's financial database.

Important limitations:

- No cloud synchronization currently exists.
- No account login currently exists.
- Different devices have separate local records.
- Different browser profiles have separate records.
- Different website origins have separate storage.
- Clearing browser/site data may remove financial records.
- Public source code does not automatically expose browser-local transactions.

Never commit:

- Real JSON backups.
- Payment screenshots.
- Bank information.
- Financial statements.
- Credentials.
- Private business records.

Use synthetic test data and isolated browser profiles.

The built-in Delhivery and Jio demo scenario may replace the existing dataset. Never run it against real production records.

Do not introduce Firebase, cloud storage, authentication or synchronization without explicit approval.

## 17. Deployment Rules

Production website:

https://dtcst.clickworthybydtc.in/

GitHub Pages publishes the application from the `main` branch.

The homepage must remain:

`index.html`

Do not accidentally rename it to `index.html.html`.

The CNAME file contains:

```text
dtcst.clickworthybydtc.in
```

Preserve the custom domain and existing deployment configuration.

Do not modify DNS records, hosting providers, repository visibility or the production domain without approval.

Use HTTPS for production financial activity.

Google Sites embedding previously caused modal scrolling, printing and browser-storage problems. Standalone hosting is preferred.

Changing the production origin can make existing IndexedDB records unavailable at the new address. Use JSON backup and restore when migrating origins.

## 18. Development and Testing Workflow

For every future change:

1. Inspect the latest source code and repository history.
2. Identify the smallest safe modification.
3. Explain the intended behavior.
4. Preserve unrelated working features.
5. Check JavaScript syntax.
6. Test the requested functionality.
7. Test relevant financial and storage regressions.
8. Verify old backup compatibility when affected.
9. Update CHANGELOG.md and relevant documentation.
10. Clearly report which tests passed and which remain unverified.

Before significant updates, retain a copy of the existing application and a private JSON backup.

Never clear browser storage simply to refresh the website.

Use a normal or hard browser refresh after deployment.

If GitHub write permissions are unavailable, provide exact manual instructions or complete updated files instead of falsely claiming a commit succeeded.

A successful GitHub commit does not prove successful deployment or correct runtime behavior.

## 19. Project Version History

### V1.0

Initial standalone application:

- Expense tracking.
- Reimbursements.
- Reserved company advances.
- IndexedDB storage.
- JSON backup and restore.
- Accountant reports.

### V1.1.0

Major usability and reliability improvements:

- Responsive modal scrolling.
- Mobile layout improvements.
- Compact A4 portrait reports.
- Detailed A4 landscape reports.
- Optional Other category details.
- Improved persistence handling.
- Improved backup validation.
- V1.0 backup compatibility.

### Subsequent Enhancements

- Timestamped backup filenames using the DTC-ST-₹ convention.
- Clickable dashboard summary cards.
- Transaction quick views.
- Improved dashboard navigation.

The source currently reports version 1.1.0. Do not assume these subsequent enhancements have been published as a separate tagged release.

Check the latest source and CHANGELOG.md before assigning future version numbers.

## 20. Final Instructions for AI Agents

Do not assume that a new feature requires a complete rewrite.

Do not sacrifice existing functionality for visual improvements.

Do not modify financial data structures without necessity.

Do not introduce dependencies merely because they are popular.

Do not invent successful test results.

Do not add an open-source license without the maintainer's approval.

When uncertain about financial behavior, data migration or major architectural changes, ask the maintainer before proceeding.

The highest priority is preserving the user's existing financial records and maintaining a reliable, simple, daily-use application.

**Make the requested improvement. Preserve everything else.**

## 21. Mandatory Project Continuity Rules (Added in V1.2 Planning)

- Read existing documentation before development.
- Preserve stable production (`main` / `dtcst.clickworthybydtc.in`).
- Use isolated staging development (`v1.2-staging`) and separate cloud resources for staging vs. production.
- Update GitHub and Notion after every significant development milestone.
- Record changes, bugs, pending tasks, tests, deployments and commit hashes.
- Maintain accurate version numbers and timestamps.
- Never claim untested functionality is verified.
- Preserve backward compatibility and existing user data.
- Never publish credentials, OAuth client secrets, refresh tokens, financial records or private backups in GitHub, Notion, frontend code or logs.
- Clearly document where the next development session should resume (`CURRENT_STATUS.md`).
- A milestone is not fully documented until GitHub and Notion have both been updated.
- Report connector failures and incomplete documentation updates explicitly.
- Do not overwrite existing documentation without reviewing it.

### Maintained Documentation Set

- `AGENTS.md` — Permanent project rules, architecture, continuity instructions
- `README.md` — Overview, usage, links to Notion & docs
- `CURRENT_STATUS.md` — Live milestone snapshot, blockers, resume point
- `CHANGELOG.md` — Version history
- `FEATURE_SPEC.md` — V1.2 functional and non-functional specifications
- `CLOUD_SETUP.md` — Cloudflare account, Worker, D1, and Google OAuth setup
- `SYNC_ARCHITECTURE.md` — Local-first sync engine, idempotency, tombstones, conflicts, attachments
- `BACKUP_MIGRATION.md` — V1.0/V1.1 compatibility, Drive backups, restore safety
- `SECURITY.md` — Threat model, auth separation, token encryption, privacy rules
- `docs/DEPLOYMENT.md` — GitHub Pages & staging/production deployment procedures
- `docs/TESTING.md` — Verification checklist and V1.2 test matrix

