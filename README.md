# Rembry — Home Inventory

Rembry keeps track of what you own, what it's worth, and where it lives. It runs as an installable web app (PWA) on phones and computers, stores everything on the device first so it's fast and works offline, and syncs through a **Rembry** folder in your own Google Drive.

## Features

- **Three-pane layout, like 1Password.**
  - Left: Dashboard, All items, Unassigned, Inbox, On loan, Wearing out, Archive, and the location tree.
  - Middle: the selected container's sub-containers and items. Search is scoped to that container, with sort, filters and an "Everything inside" toggle.
  - Right: details for the selected item or container.
  - On phones the panes stack (locations, then list, then details) with a back button.
  - Each selection has its own URL (e.g. `#/c/<container>/i/<item>`), so browser back/forward works.
- **Containers, nested as deep as you like.** For example: Home › Garage › Workshop › Tools Bin. Each level shows its sub-containers and items side by side, breadcrumb links, photos and documents, its own fields, and value totals for that level and for everything inside. Rearrange by dragging containers (in the tree or the middle list) or with **Move**. Container details include a value breakdown by sub-location.
- **Container types** (Property, Room, Bin, Vehicle, Closet…) each have their own fields, such as a VIN or an insurance policy #, and can hide item fields that don't apply. Any container can also customize item fields for itself and everything inside it.
- **Item pages** can be saved with just one field filled in. One card holds the photo, the title and the shared details. Each item starts with a short list of fields, chosen by its category: style and size only for clothing and jewelry, power/fuel for appliances, VIN, license plate and insurance policy # for vehicles, activation code and *Installed on* for digital assets. **+ More fields** adds any other field from a searchable list, or creates a new one on the spot. Set a quantity above 1 and the unit details repeat for each unit, each in its own card: serial number, condition, purchase date and price, vendor, life span, warranty, location, notes, photos. Identical bulk items (40 screws) can stay as one record.
- **Dates the way you write them.** Enter a year (2021), a month (6/2021, June 2021) or a full date (June 6 2021, 6/6/21, 2021-06-06).
- **Digital assets.** Software and other digital goods keep their activation code, and *Installed on* links to the devices in your inventory (or adds a new one). Each device lists what is installed on it.
- **Edit only with the pencil.** Pages open read-only.
- **Fast moves.** The location picker has type-to-search, recent places, and "create here". You can also drag an item onto a container in the tree.
- **Photos.** Take them with the device camera (or a webcam on desktop) or pick files. Photos are downscaled (1600 px JPEG by default) to save space. Documents and PDFs are kept as-is.
- **Archive.** Mark units lost, stolen, sold, donated, discarded and so on. The Archive keeps the full record and the path the item came from, and restores in one tap.
- **Values.** Each unit is valued at the item's current retail price (what it would cost to replace), else its purchase price. Containers show how many units have no value yet.
- **Dashboard.** Search first, then totals,  (names, brands, serials, notes, places), filters (category, location, status, photos, missing value), and sorting by recently added or recently edited with the date and time.
- **Spreadsheet export.** Export the whole inventory or any container (optionally including sub-containers and archived items) to **.xlsx** or **CSV**. Turn columns and individual rows on or off, choose one row per unit or one per item, and get a totals row. Google Drive links to photos and receipts can be included, which is handy for insurance claims.
- **Quick add, Inbox and Add several.** ⚡ Quick add (press **Q** on any page) takes just a name (paste a list for one item per line); those items wait in the 📥 Inbox until you fill in their details. **Add several** is a spreadsheet-like grid (name, location, qty, any fields, photos) with location autocomplete. Typed paths that don't exist yet are created. It warns when a row looks like something you already own and offers to add it as another unit instead. You can paste straight from a spreadsheet.
- **Loans.** Mark any item, unit or whole container as lent out: to whom, since when, due back. The 🤝 *On loan* list sorts by what's due soonest and flags overdue loans. Rembry notifies you while it's open, and each loan can add a reminder to your phone's calendar (.ics with alarms).
- **Wearing out.** The ⏳ list shows items near or past the end of their life span (purchase or manufactured date plus a life span such as “10 years”), most worn out first, so replacements can be planned.
- **Fill in the gaps.** The dashboard asks for one missing detail at a time (a photo, a price, a serial number, where something lives), with ask-later and don't-ask-again.
- **Camera scanning.** Scan a UPC/EAN barcode into the UPC field. Point the camera at a serial-number label and Rembry reads it (on-device OCR, plus any barcode on the label) and lets you confirm or fix the number. Serial and asset numbers have an **N/A** checkbox.
- **Insurance claim PDF.** From Export: a cover page with policy, claim and loss details, a schedule of items with price paid and replacement totals, and a section per item with photos, every field and the receipts on file.
- **Light and dark mode**, following the system or set in Settings › General.
- **Undo / redo** for the last 30 changes (Ctrl/⌘+Z, Ctrl/⌘+Shift+Z, or the arrows). Changes also show an Undo button in a toast.
- **Sync indicator** that is always visible: *Saved on device* · *Saving…* · *Synced 1:43 PM* · *Offline* · *Reconnect* · *Sync error*. Google's sign-in lasts an hour; Rembry renews it quietly on your next tap. Settings › Sync shows where the data file is in Drive, with links to open it.
- **Settings.** Rename, hide, reorder and add global fields (text, long text, number, money, date, link, yes/no, choice list, links to items), choose which categories each field shows for, manage container types, currency, photo size, backups and change history.

## How data is stored

| Where | What |
| --- | --- |
| Browser (IndexedDB) | The working copy, used offline and instantly. |
| `Google Drive/Rembry/rembry-data.json` | All records, merged record by record between devices. The newest edit of each record wins, and deletions sync. |
| `Google Drive/Rembry/files/` | Photos, manuals and receipts as ordinary files. Other devices download them when first viewed. |
| `Google Drive/Rembry/backups/` | One dated copy of the data file per day, keeping the last 14. |

Rembry asks for the `drive.file` permission only, so it can see the files it created and nothing else in your Drive.

## Setup

```bash
npm install
npm run dev        # http://localhost:5173
npm test           # unit tests
npm run build      # production build in dist/
```

### Going live (one-time)

The app is published to **https://ghadam23.github.io/Rembry/** by `.github/workflows/deploy.yml` on every push to the default branch.

1. **Turn on GitHub Pages:** in the repository, go to **Settings › Pages** and set **Source** to **GitHub Actions**. GitHub Pages needs the repository to be **public**, or a paid GitHub plan for a private one. The code holds no personal data; your inventory lives only on your devices and in your Google Drive.
2. **Re-run the deploy:** open **Actions › Deploy to GitHub Pages › Run workflow**, or push any commit.

### Connecting Google Drive (one-time)

Rembry has no server, so it needs an OAuth client ID from your own Google Cloud project. It's free.

1. Go to <https://console.cloud.google.com/>, create a project (e.g. "Rembry"), then open **APIs & Services › Library**, search for **Google Drive API** and click **Enable**.
2. **Google Auth Platform / OAuth consent screen:** set **Audience** to *External*, fill in the app name and your email, and add your Google account under **Test users**. "Testing" mode is fine for personal use.
3. **Clients › Create client:** choose *Web application*. Under **Authorized JavaScript origins**, add `https://ghadam23.github.io` (no path) and, for local development, `http://localhost:5173`. Redirect URIs aren't needed.
4. Copy the client ID (`…apps.googleusercontent.com`) and put it in `src/config.ts`; it isn't a secret. Every device then only needs **Connect Google Drive**. Alternatively, paste it into **Settings › Sync & backup** on each device.

On a second device, open the site and click **Connect Google Drive** on the welcome screen *before* adding anything; your inventory downloads from Drive.

Google's browser sign-in tokens last about an hour. When one expires, the indicator shows **Reconnect**. Tap it to continue; nothing is lost in the meantime, because changes stay on the device until they sync.

## Project layout

```
src/
  db/        schema.ts (data model), db.ts (IndexedDB via Dexie), ops.ts (undoable changes), defaults.ts, sample.ts
  sync/      drive.ts (Google Drive REST + sign-in), engine.ts (sync loop + status), merge.ts (record-level merge)
  lib/       model.ts (hierarchy, paths, value totals, field rules), export.ts (CSV/XLSX), search.ts, image.ts, format.ts
  components/ Sidebar (search + tree), LocationPicker, Attachments (camera/files), SyncIndicator, common UI
  pages/     Dashboard, ContainerPage, ItemPage, ArchivePage, ExportPage, SettingsPage
tests/       core.test.ts (undo/redo, hierarchy & totals, archive, merge, export)
```
