# Omarchy Integration

Suppliant reads Omarchy's rendered theme file — 100% user-space, zero `sudo`, zero background daemons.

```bash
cp examples/omarchy/suppliant-theme.json.tpl ~/.config/omarchy/themed/
omarchy hook install theme-set examples/omarchy/10-suppliant-theme
omarchy theme refresh
mise run build
```

Because Chromium blocks extension fetches to symlinks pointing outside `dist/`, `build.ts` copies the rendered theme into `dist/theme.json`, and the `theme-set` hook keeps `dist/theme.json` updated live whenever you run `omarchy theme set <theme>`.

The Ardia plugin reads Omarchy's rendered theme itself and restyles on every `omarchy theme set`, so it doesn't need the hook or a rebuild.
