# Omarchy Integration

Suppliant reads Omarchy's rendered theme file automatically — 100% user-space, zero `sudo`, zero background daemons.

```bash
cp examples/omarchy/suppliant-theme.json.tpl ~/.config/omarchy/themed/
omarchy theme refresh
mise run build
```

`build.ts` symlinks `dist/theme.json` directly to `~/.local/state/omarchy/current/theme/suppliant-theme.json`, so running `omarchy theme set <theme>` updates Suppliant's palette, hints, HUD, and New Tab live on focus.
