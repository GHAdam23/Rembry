# Rembry — Home Inventory

Rembry keeps track of what you own, what it's worth, and where it lives. It runs as an installable web app (PWA) on phones and computers, stores everything on the device first so it's fast and works offline, and syncs through a **Rembry** folder in your own Google Drive.

## Features

- **Three-pane layout, like 1Password.**
  - Left: Dashboard, All items, Unassigned, Archive, and the location tree.
  - Middle: the selected container's sub-containers and items. Search is scoped to that container, with sort, filters and an "Everything inside" toggle.
  - Right: details for the selected item or container.
  - On phones the panes stack (locations, then list, then details) with a back button.
  - Each selection has its own URL (e.g. `#/c/<container>/i/<item>`), so browser back/forward works.
- **Containers, nested as deep as you like.** For example: Home › Garage › Workshop › Tools Bin. Each level shows its sub-containers and items side by side, breadcrumb links, photos and documents, its own fields, and value totals for that level and for everything inside. Rearrange by dragging containers (in the tree or the middle list) or with **Move**. Container details include a value breakdown by sub-location.
- **Container types** (Property, Room, Bin, Vehicle, Closet…) each have their own fields, such as a VIN or an insurance policy #, and can hide item fields that don't apply. Any container can also customize item fields for itself and everything inside it.
- **Item pages** can be saved with just one field filled in. The banner holds the shared details: brand, model, category, short and long description, UPC, quantity, tags, photos, manuals. Set a quantity above 1 and the unit details repeat for each unit: serial number, asset number, condition, purchase date and price, vendor, cost to replace, life span, warranty, location, notes, photos. Identical bulk items (40 screws) can stay as one record.
- **Edit only with the pencil.** Pages open read-only.
- **Fast moves.** The location picker has type-to-search, recent places, and "create here". You can also drag an item onto a container in the tree.
- **Photos.** Take them with the device camera (or a webcam on desktop) or pick files. Photos are downscaled (1600 px JPEG by default) to save space. Documents and PDFs are kept as-is.
- **Archive.** Mark units lost, stolen, sold, donated, discarded and so on. The Archive keeps the full record and the path the item came from, and restores in one tap.
- **Values.** Each unit is valued at its cost to replace, else its purchase price, else the current retail price. Containers show how many units have no value yet.
- **Dashboard.** Totals, search (names, brands, serials, notes, places), filters (category, location, status, photos, missing value), and sorting by recently added or recently edited with the date and time.
- **Spreadsheet export.** Export the whole inventory or any container (optionally including sub-containers and archived items) to **.xlsx** or **CSV**. Turn columns and individual rows on or off, choose one row per unit or one per item, and get a totals row. Google Drive links to photos and receipts can be included, which is handy for insurance claims.
- **Undo / redo** for the last 30 changes (Ctrl/⌘+Z, Ctrl/⌘+Shift+Z, or the arrows). Changes also show an Undo button in a toast.
- **Sync indicator** that is always visible: *Saved on device* · *Saving…* · *Synced* · *Offline* · *Reconnect* · *Sync error*.
- **Settings.** Rename, hide, reorder and add global fields (text, long text, number, money, date, link, yes/no, choice list), manage container types, currency, photo size, backups and change history.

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

### Connecting Google Drive (one-time)

Rembry has no server, so it needs an OAuth client ID from your own Google Cloud project. It's free.

1. Go to <https://console.cloud.google.com/>, create a project (e.g. "Rembry"), then open **APIs & Services › Library**, search for **Google Drive API** and click **Enable**.
2. **APIs & Services › OAuth consent screen**: choose *External*, fill in the app name and your email, and add yourself under **Test users**. You can leave it in "Testing" for personal use.
3. **APIs & Services › Credentials › Create credentials › OAuth client ID**: choose *Web application*. Under **Authorized JavaScript origins**, add every address you'll open Rembry from, for example `http://localhost:5173` and `https://<your-github-user>.github.io`.
4. Copy the client ID (`…apps.googleusercontent.com`). In Rembry, go to **Settings › Sync & backup**, paste it, and click **Connect Google Drive**. Do the same on each device. Alternatively, build with `VITE_GOOGLE_CLIENT_ID` set (the deploy workflow reads the `GOOGLE_CLIENT_ID` repository variable), and the field is pre-filled.

Google's browser sign-in tokens last about an hour. When one expires, the indicator shows **Reconnect**. Tap it to continue; nothing is lost in the meantime, because changes stay on the device until they sync.

### Hosting on GitHub Pages

`.github/workflows/deploy.yml` builds and publishes the app on every push to `main`. In the repository, go to **Settings › Pages** and set **Source** to *GitHub Actions*. Optionally, add a repository variable `GOOGLE_CLIENT_ID`. The app will be at `https://<user>.github.io/<repo>/`. Open it on your phone and use **Add to Home Screen** to install it.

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
