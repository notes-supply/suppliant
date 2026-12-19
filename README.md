# Suppliant

A lean, zero-dependency, keyboard-driven MV3 extension for Chromium.

Built to stay out of the way: no frameworks, no background daemons, no idle DOM on pages, and a compiled TypeScript config under `$XDG_CONFIG_HOME/suppliant/`.

## Features

- **Modal keymaps** (`normal`, `insert`, `ignore`, `hint`, `palette`) with Vim numeric counts (`5j`, `2gt`, `2H`) and per-site rules (`siteRules`).
- **Fast hinting** (`f`, `F`, `s` hand-cursor fallback, `yf` link yank) with cross-frame iframe support and scroll auto-dismiss.
- **Fuzzy palette** (`<Space><Space>` tabs, `o`/`O` omni, `:` commands, `Alt+Space` popup) with `Ctrl+j`/`Ctrl+k` navigation.
- **Browser-level `Ctrl+j`/`Ctrl+k`** tab switching via `chrome.commands` (navigates the palette when open).
- **Per-origin site reset** (`<Space>cs`) and optional multi-account Google tab jumping + favicon badges.
- **XDG theming** from `$XDG_CONFIG_HOME/suppliant/theme.json` (or Omarchy's rendered theme if present).

## Quickstart

Tooling and tasks are managed with [mise](https://mise.jdx.dev/):

```bash
mise install          # installs the pinned Bun version
mise run init-config  # optional: creates ~/.config/suppliant/config.ts
mise run build        # builds minified extension into dist/
```

Load `dist/` as an unpacked extension in `chrome://extensions` (or pass `--load-extension=/path/to/suppliant/dist` to Chromium).

### Tasks

```bash
mise run build        # release build -> dist/
mise run watch        # dev build + watch src/ and ~/.config/suppliant/
mise run test         # unit tests
mise run e2e          # headless Chromium CDP E2E suite (needs openssl)
mise run check        # build + unit + E2E
```

## Configuration

User configuration lives at `$XDG_CONFIG_HOME/suppliant/config.ts` (default `~/.config/suppliant/config.ts`, override with `SUPPLIANT_CONFIG`). See [`config.example.ts`](config.example.ts), [`examples/`](examples/) (including [Omarchy theming](examples/omarchy/README.md)), and [`src/config.defaults.ts`](src/config.defaults.ts).

Running `mise run build` also keeps `~/.config/suppliant/tsconfig.json` synced so your editor gets full TypeScript autocomplete.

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
