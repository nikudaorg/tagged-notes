<img src="assets/icon.svg" width="64" height="64" alt="">

# Notes

A local, tag-based markdown notes app that runs in your browser. It works much like Obsidian, but uses tags instead of folders and keeps the full history of every note.

- Every note is a real `.md` file in a folder you choose. Nothing leaves your machine.
- There are no folders. Notes carry tags, and the sidebar shows tags as folders you can open into one another.
- Every save is kept with a timestamp, and restoring an old version never deletes anything.
- Markdown, LaTeX, footnotes, callouts and live preview work as in Obsidian.

---

## 1. Install (once)

### What you need

| Tool | Version | Check with |
|---|---|---|
| [Node.js](https://nodejs.org) | **22.13 or newer** (24 recommended) | `node -v` |
| [pnpm](https://pnpm.io) | 10 or newer | `pnpm -v` |
| git | any | `git --version` |

On macOS with [Homebrew](https://brew.sh):

```sh
brew install node pnpm git
```

Elsewhere, install Node from nodejs.org (or with `nvm install 24`), then turn on pnpm, which ships with Node:

```sh
corepack enable pnpm
```

### Get the code

```sh
git clone https://github.com/nikudaorg/notes-app-web.git ~/notes-app-web
cd ~/notes-app-web
pnpm install
```

## 2. Start it

```sh
cd ~/notes-app-web
pnpm start
```

This builds the app and starts the server. Once you see `Notes running at http://localhost:4317`, open **http://localhost:4317** in Chrome (or any Chromium-based browser).

Stop it with `Ctrl+C`. Your notes are safe at any point: every change is saved within a second.

## 3. Create your first vault

A vault is a folder of notes. On first launch the app shows the vault screen:

1. Use the folder browser to go to where you want your notes, for example your home folder.
2. Type a name such as `Notes` and click **Create here**. This creates `~/Notes`.
   To use a folder that already holds markdown files, open that folder and click **Open this folder as vault** instead. The app adds a small frontmatter header (id, created date, tags) to each file and leaves the content alone.
3. You're in. Press `⌘N` to write your first note.

The app remembers the last vault you opened. To switch or add vaults, click the vault name at the bottom of the sidebar.

## 4. Make it feel like an app (recommended)

In a normal browser tab, Chrome keeps some shortcuts for itself: `Ctrl+Tab`, `⌘W`, `⌘T` and `⌘N`. Give the app its own window so those shortcuts reach it.

### Desktop app (macOS)

`desktop/` builds a small standalone app around the local server. It has its own name and icon, its own Dock and `⌘Tab` entry, and is found by Spotlight and Raycast like any other app:

```sh
cd ~/notes-app-web/desktop
pnpm install
pnpm run install-app --name "Notes"     # any name you like; installs ~/Applications/Notes.app
```

- If the server isn't running, the app starts the background service from step 5 and waits for it.
- All of the app's shortcuts reach it. The window closes with `⇧⌘W`, and `⌘Q` quits.
- Its settings (theme, line height, …) are its own, separate from the browser's.
- Options: `--url http://localhost:5000` if the server runs on another port.
- Run `pnpm run install-app` again after updating (step 6) when `desktop/` changed. Quit the app first.

### Browser window

- **Chrome:** open http://localhost:4317, then ⋮ menu → **Cast, save and share → Install page as app…**
- Or launch a bare window from the terminal:
  ```sh
  open -na "Google Chrome" --args --app=http://localhost:4317   # macOS
  google-chrome --app=http://localhost:4317                      # Linux
  ```

The installed app shows up in the Dock / Launchpad like any other app. It still needs the server from step 2 or 5 to be running.

## 5. Keep it running in the background (optional)

So you don't have to run `pnpm start` each time, let your OS start the server at login.

<details>
<summary><b>macOS (launchd)</b></summary>

```sh
cd ~/notes-app-web
pnpm build
NODE_DIR="$(dirname "$(command -v node)")"
cat > ~/Library/LaunchAgents/local.notes-app.plist <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>local.notes-app</string>
  <key>WorkingDirectory</key><string>$HOME/notes-app-web</string>
  <key>ProgramArguments</key>
  <array>
    <string>$NODE_DIR/node</string>
    <string>$HOME/notes-app-web/node_modules/tsx/dist/cli.mjs</string>
    <string>src/server/main.ts</string>
  </array>
  <key>EnvironmentVariables</key>
  <dict><key>NODE_ENV</key><string>production</string></dict>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>StandardOutPath</key><string>$HOME/Library/Logs/notes-app.log</string>
  <key>StandardErrorPath</key><string>$HOME/Library/Logs/notes-app.log</string>
</dict>
</plist>
EOF
launchctl load ~/Library/LaunchAgents/local.notes-app.plist
```

To stop it, run `launchctl unload ~/Library/LaunchAgents/local.notes-app.plist`. Logs are in `~/Library/Logs/notes-app.log`.
</details>

<details>
<summary><b>Linux (systemd user service)</b></summary>

```sh
cd ~/notes-app-web
pnpm build
mkdir -p ~/.config/systemd/user
cat > ~/.config/systemd/user/notes-app.service <<EOF
[Unit]
Description=Notes app

[Service]
WorkingDirectory=$HOME/notes-app-web
Environment=NODE_ENV=production
ExecStart=$(command -v node) $HOME/notes-app-web/node_modules/tsx/dist/cli.mjs src/server/main.ts
Restart=on-failure

[Install]
WantedBy=default.target
EOF
systemctl --user enable --now notes-app
```

To stop it, run `systemctl --user disable --now notes-app`. Logs: `journalctl --user -u notes-app`.
</details>

## 6. Update

```sh
cd ~/notes-app-web
git pull
pnpm install
pnpm build
```

Then restart the server: `Ctrl+C` and `pnpm start`, or `launchctl unload` + `load` / `systemctl --user restart notes-app`. Your vaults live outside this folder and are never touched by updates.

If you use the desktop app and `desktop/` changed, rebuild it too: quit the app, then `cd desktop && pnpm install && pnpm run install-app --name "Notes"`.

---

## Using it

### Tags instead of folders
- The sidebar lists every tag as a folder. Open a tag to see the notes that have it and, as sub-folders, every other tag those notes share. Open `work › ideas` and you see the notes tagged both.
- Notes without tags sit at the top level.
- **New notes go where you are.** With a tag (or a note inside a tag) selected, `⌘N` creates the note with those tags. ⌘-click several tags to combine them.
- Add tags in the bar under a note's title (`⌥T` jumps there), or right-click notes → **Add tag…**.
- The sort button in the sidebar header orders tags and notes by modified time, created time or name.

### The file tree
| Key | Action |
|---|---|
| ↑ ↓ | Move and open notes |
| ← → | Collapse / expand tags |
| **Enter** | Rename |
| **fn+Delete** or `⌘⌫` | Move to trash* |
| `⌘C`, then `⌘V` | Duplicate the copied notes; the copies keep their tags and gain the selected ones |
| `⌘Enter` | Open and start typing |
| ⌘-click / ⇧-click | Select several |
| Typing letters | Jump to a matching name |

\* A note is deleted outright only if it is completely untouched: never edited, renamed or re-tagged, with an empty body and its default name. Anything else goes to the trash (sidebar trash icon), where you can restore it or delete it for good.

**Drag and drop**
- Drag notes onto a tag to move them there; hold ⌥ to add the tag instead of moving.
- Drag a tag onto another tag to nest it.
- Drag notes into the editor to insert links, onto the tab bar to open them, or to a pane edge to split.
- Drag tabs to reorder, move or split them.
- Drop files from Finder onto a tag to import them (`.md` files become notes), or onto the editor to attach them.

### Writing
- Live preview works as in Obsidian: formatting renders as you type, and the raw markdown shows wherever your cursor is. `⌘E` toggles the full reading view.
- `$x^2$` gives inline math and `$$ … $$` display math (KaTeX). You also get `[^1]` footnotes, `> [!note]` callouts, `- [ ]` tasks, `==highlight==`, tables and code blocks.
- **Links:** type `[[` and pick a note. Picking a name that doesn't exist yet creates it. Click a link to follow it, or ⌘-click to open it in a new tab. Renaming a note updates every link to it, and the notes linking to the current one are listed at its bottom.
- **Attachments:** drop or paste any file into a note. Files are stored in the vault's hidden `.notes/attachments` folder, not next to your notes. Images, video, audio and PDFs show inline.
- **PDF:** note menu (⋯) → **Export to PDF**. The desktop app asks where to save and writes the file itself: A4, with selectable text, working links and the headings as the PDF's outline. A browser doesn't let pages write PDFs, so there the print dialog opens; choose "Save as PDF" in it. Long code lines wrap, tables and formulas wider than the page are scaled down, closed toggles stay closed, and audio, video and embedded PDFs appear as file names. A line containing only `\pagebreak` starts a new page in the PDF; while editing it shows only as a marker.
- The word and character count is shown bottom right. When text is selected, it counts the selection.
- **Line height and paragraph spacing** are set in Settings (`⌘,`) and apply to every note, in the editor, the reading view and PDF export.
- Nested list items indent by one step per level, whether you indent with tabs or spaces, and wrapped lines stay aligned with the item's text.
- **Toggle items:** `- [>] Title` is a closed toggle and `- [v] Title` an open one. Everything indented under the item (nested lists, paragraphs, more toggles) is what it shows and hides. Click the triangle, or press `⌘Enter` on the item's line, to open or close it. The state is saved in the note, so it stays that way in every view and window. Enter at the end of an open toggle's title adds an item inside it; on a closed one it adds an item after everything the toggle hides.

### History
Note menu (⋯) → **Version history** lists every saved version with its time and highlights what changed. **Restore this version** adds the old text as a new version; nothing is ever removed from history.

### Daily notes
`⌥D` (or the calendar icon) opens today's note, named like `2026-11-29` and tagged `daily`. It's created on first use.

### Tabs, panes and windows
| Keys | Action |
|---|---|
| `⌘T` / `⌘W` / `⇧⌘T` | New tab / close tab / reopen closed tab |
| `Ctrl+Tab` / `Ctrl+⇧Tab` | Next / previous tab (also `⇧⌘]` / `⇧⌘[`) |
| `⌘1` … `⌘9` | Go to tab |
| `⌘\` / `⇧⌘\` | Split right / down |
| `⌘⌥←` / `⌘⌥→` | Back / forward |
| `⌘O` | Quick switcher (`⇧Enter` creates a note) |
| `⌘P` | Command palette |
| `⇧⌘F` | Search all notes (supports `"exact phrase"` and `tag:name`) |
| `⌘,` | Settings, including the light/dark theme and the full shortcut list |

Use the note menu → **Open in new window** for a separate window. All windows stay in sync.

Editor: `⌘B` bold, `⌘I` italic, `⇧⌘H` highlight, `⌘K` markdown link, `⌘L` toggle checkbox, `⌘Enter` open/close toggle item, `⌥Enter` follow link, `⌘F` find in note.

---

## Your data

```
~/Notes/                     ← your vault
  Meeting notes.md           ← one plain markdown file per note, title = file name
  2026-11-29.md
  .notes/                    ← managed by the app
    vault.db                 ← edit history, trash list, attachment list (SQLite)
    trash/                   ← trashed notes
    attachments/<id>/        ← attached files
```

A note file looks like:

```markdown
---
id: k3j4h5x8q2mz
created: 2026-11-29T10:00:00.000Z
tags: [ work, ideas ]
---
The note's text.
```

- **Edit anywhere.** You can open and edit the files in any editor while the app runs. Changes appear live and are recorded in history.
- **Backups.** Back up or sync the whole vault folder, including `.notes`, to keep history and attachments. Time Machine, iCloud Drive or git all work. Avoid editing the same vault on two machines at the same time.
- **Moving a vault.** Quit the app, move the folder, then open it again with **Open this folder as vault**. The list of vaults is stored in `~/.config/notes-app/vaults.json`.

## Settings

All optional, set as environment variables before `pnpm start`:

| Variable | Default | Meaning |
|---|---|---|
| `NOTES_PORT` | `4317` | Port. The server only listens on 127.0.0.1, so other devices can't reach it. |
| `NOTES_CONFIG_DIR` | `~/.config/notes-app` | Where the list of vaults is kept |
| `NOTES_FS_ROOT` | your home folder | Vaults can only be created inside this folder |

Example: `NOTES_PORT=5000 pnpm start`.

## Troubleshooting

- **`Error: listen EADDRINUSE`**: the app (or something else) is already using the port. If the background service from step 5 is running, just open http://localhost:4317. Otherwise pick another port with `NOTES_PORT`.
- **`No such built-in module: node:sqlite`**: your Node is too old. Install Node 22.13+ (`node -v`).
- **`Client not built` page**: run `pnpm build` (or use `pnpm start`, which builds first).
- **`Ctrl+Tab` / `⌘W` don't work**: you're in a normal browser tab. Install the app (step 4).
- **A blank or error page after an update**: run `pnpm install && pnpm build`, restart the server, and reload the page.

## Development

```sh
pnpm dev         # server with auto-reload + Vite dev server at http://localhost:5317
pnpm test        # vault storage and tag tree tests
pnpm typecheck
```

Layout:
- `src/server` is the Hono + tRPC server, with the vault storage in `src/server/vault`.
- `src/client` is the React + CodeMirror 6 app.
- `src/shared` holds the domain types used by both.
- `desktop` is the Electron desktop app (its own pnpm project): `pnpm start` there runs it against the server, `pnpm typecheck` checks it.
