# Suppliant

A lean, zero-dependency, keyboard-driven MV3 extension for Chromium, and a plugin for [Ardia](https://github.com/ardia-browser/ardia).

Built to stay out of the way: no frameworks, no background daemons, no idle DOM on pages, and config under `$XDG_CONFIG_HOME/suppliant/`. Page loads don't wake the background worker, except on Google app pages when you've set up Google accounts and while a tab has Suppliant switched off with `Alt+i`. Iframes only get Suppliant once you focus one or hint across frames.

## Features

- **Modal keymaps** (`normal`, `insert`, `ignore`, `hint`, `palette`) with Vim numeric counts (`5j`, `2gt`, `2H`) and per-site rules (`siteRules`).
- **Fast hinting** (`f`, `F`, `s` hand-cursor fallback, `yf` link yank) with cross-frame iframe support and scroll auto-dismiss.
- **Fuzzy palette** (`<Space><Space>` tabs, `o`/`O` omni, `:` commands, `Alt+Space` popup) with `Ctrl+j`/`Ctrl+k` navigation.
- **Browser-level `Ctrl+j`/`Ctrl+k`** tab switching via `chrome.commands`, or Ardia plugin shortcuts (navigates the palette when open).
- **Per-origin site reset** (`<Space>cs`) and optional multi-account Google tab jumping + favicon badges.
- **XDG theming** from `$XDG_CONFIG_HOME/suppliant/theme.json` (or Omarchy's rendered theme if present).

## Install

### Ardia

```bash
curl -fsSL https://github.com/notes-supply/suppliant/releases/latest/download/install.sh | sh
```

Then turn it on in Ardia under **Settings › Plugins › Suppliant**. Rerun the command to update.

The plugin installs the extension into every profile and binds `Ctrl+j`/`Ctrl+k`. Tab switching (`Ctrl+j`/`Ctrl+k`, `gt`, `g0`, `g$`), `<C-6>`, the tab palette, closing, duplicating and opening tabs all go through Ardia, so they follow the sidebar's order and include sleeping and pinned tabs. Edits to `~/.config/suppliant/config.json` and the theme apply right away, with no rebuild or reload. The new tab page is left to Ardia's own.

### Chromium

```bash
curl -fsSL https://github.com/notes-supply/suppliant/releases/latest/download/install.sh | sh -s -- --chromium
```

This puts the extension in `~/.local/share/suppliant/chromium` with your `config.json` and theme. Load it with `--load-extension=` (for example in `~/.config/chromium-flags.conf`) or **Load unpacked** in `chrome://extensions`. Rerun it after editing your config.

### From source

Tooling and tasks are managed with [mise](https://mise.jdx.dev/):

```bash
mise install          # installs the pinned Bun version
mise run init-config  # optional: creates ~/.config/suppliant/config.ts
mise run build        # builds minified extension into dist/
mise run install-ardia  # or: builds the Ardia plugin and installs it
```

Load `dist/` as an unpacked extension in `chrome://extensions` (or pass `--load-extension=/path/to/suppliant/dist` to Chromium).

### Tasks

```bash
mise run build        # build with your config -> dist/
mise run watch        # dev build + watch src/ and ~/.config/suppliant/
mise run ardia        # Ardia plugin with your config -> dist-ardia/suppliant/
mise run test         # unit tests
mise run e2e          # headless Chromium CDP E2E suite (needs openssl)
mise run e2e-ardia    # the plugin in a scratch Ardia on a hidden sway display
mise run bench        # page JS heap, script time and background wake-ups per build
mise run release      # prebuilt zips without personal config -> release/
mise run check        # build + unit + E2E
```

## Configuration

Settings live in `$XDG_CONFIG_HOME/suppliant/config.json` (default `~/.config/suppliant/config.json`), read at runtime:

```json
{
  "leader": "<Space>",
  "extraSiteRules": [{ "match": "https://www.netflix.com/*", "mode": "ignore" }],
  "normalKeymaps": { "<leader>d": null, "x": "tab.close" }
}
```

Write regexes as strings, like `"/^https:\\/\\/.*\\.example\\.com\\//i"`. Builds from source also read `config.ts` when there's no `config.json` (override the path with `SUPPLIANT_CONFIG`), and keep `~/.config/suppliant/tsconfig.json` synced so your editor gets full TypeScript autocomplete. See [`config.example.ts`](config.example.ts), [`examples/`](examples/) (including [Omarchy theming](examples/omarchy/README.md)), and [`src/config.defaults.ts`](src/config.defaults.ts).

Theme files are resolved in order:
1. `$XDG_CONFIG_HOME/suppliant/theme.json`
2. `$XDG_STATE_HOME/omarchy/current/theme/suppliant-theme.json`
3. Built-in default theme

## Default Keybindings

Leader is `<Space>`.

| Keys | Action |
|---|---|
| `j` / `k` / `h` / `l` / `d` / `u` / `gg` / `G` | Scroll (supports counts) |
| `H` / `L` / `r` / `R` | Back / forward / reload / hard reload |
| `Ctrl+j` / `Ctrl+k` | Next / previous tab (or move inside palette) |
| `<Space>d` / `X` | Close tab / reopen closed tab |
| `gt` / `gT` / `<C-6>` / `<Space>p` / `<Space>m` | Tab nav, alternate (MRU), pin, mute |
| `f` / `F` / `s` / `yf` / `yy` | Hints & yank |
| `<Space><Space>` / `o` / `O` / `:` / `Alt+Space` | Tabs / omni / commands / popup palette |
| `i` / `Esc` | Insert / Normal mode |
| `Alt+i` / `Ctrl+Esc` / `<Space>i` / `Alt+Shift+I` | Toggle Ignore mode |
| `<Space>cs` | Clear active origin storage & cookies |

`yy` (current page) and `yf` (hinted link) copy the [sharing.sh](https://sharing.sh/) link for anything sharing.sh can preview, such as posts, videos, Reddit threads, SoundCloud tracks, GitHub, Hugging Face, papers and Claude artifacts. Discord, Slack and Telegram then show a preview, with captions and titles translated to English. Other links copy as-is.

On X, YouTube, Instagram, Bluesky, Reddit, SoundCloud, Claude, ChatGPT and GitHub, the site's own share and copy-link buttons copy the sharing.sh link as well when the link points at that site. Git clone URLs copy as-is.

Suppliant converts links locally with sharing.sh's own parser in [`vendor/sharing-links`](vendor/sharing-links). Only Reddit and SoundCloud app short links ask sharing.sh to resolve them. Each copied link also asks sharing.sh to prepare its preview. Run `mise run update-sharing-links` to pick up new sharing.sh link types.

## License

Licensed under either of:

- [Apache License, Version 2.0](LICENSE-APACHE)
- [MIT license](LICENSE-MIT)

at your option.
