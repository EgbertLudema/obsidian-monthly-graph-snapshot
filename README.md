# Monthly Graph Snapshot

Watch your vault grow. This plugin saves an image of your graph view to a fixed folder on the last day of every month.

## Features

- **Monthly snapshot** on the last day of the month, saved as `Graph snapshots/YYYY-MM.png`.
- **Catch-up:** if Obsidian was closed on the last day (holiday, weekend, laptop off), the missed snapshot is taken the next time you open Obsidian, named after the month it belongs to.
- **Snapshot note** (optional): a `YYYY-MM.md` note next to each image with the number of notes and links at that moment, so you can track growth with Dataview or Bases.
- **Auto-crop** (optional): trims the empty space around the graph.
- **Manual snapshot:** run *Monthly Graph Snapshot: Take snapshot now* from the command palette.

## How it works

While Obsidian is open, the plugin checks one minute after startup and then every hour. When a snapshot is due, it briefly opens the graph view in a new tab, waits for it to settle (10 seconds by default), saves the image and closes the tab again.

The snapshot uses your global graph view settings (filters, groups, colors, display options).

## Settings

| Setting | Default | Description |
| --- | --- | --- |
| Snapshot folder | `Graph snapshots` | Where snapshots are stored |
| Settle time | `10` seconds | How long the graph may settle before capture |
| Crop to graph | on | Trim empty space around the graph |
| Note per snapshot | on | Create a note with note and link counts |

## Notes and limitations

- **Desktop only.**
- Snapshots are only taken while Obsidian is running. A caught-up snapshot shows the vault as it is at the moment of catching up, not as it was on the last day of the month.
- Only the most recent missed month is caught up. Months before the plugin was installed are skipped.
- Obsidian has no public API for exporting the graph view. This plugin reads the graph canvas (with a fallback to an Electron screenshot of the graph area), which relies on internal behavior that may change in future Obsidian versions.

## Installation

From Obsidian: **Settings → Community plugins → Browse**, search for *Monthly Graph Snapshot*.

Manually: copy `main.js` and `manifest.json` into `<vault>/.obsidian/plugins/monthly-graph-snapshot/`, restart Obsidian and enable the plugin.

## License

MIT
