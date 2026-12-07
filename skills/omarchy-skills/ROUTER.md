# Omarchy skills router

Routes an Omarchy task to one sub-skill folder under `subskills/`, relative to
this file. Read one `subskills/<name>/SKILL.md`, then follow it. Load exactly
one. Resolve relative paths inside a sub-skill against its own folder.

When two sub-skills seem to match, prefer the more specific one. The
`subskills/omarchy` sub-skill covers desktop customization. The
`omarchy-make-*` sub-skills cover building new things.

| Task | Sub-skill |
|---|---|
| Customize the desktop: Hyprland, keybindings, monitors, window rules, gaps, borders, blur, opacity, workspaces, the bar, dock, themes, fonts, backgrounds, terminal config, default apps, web apps, installing software, environment variables, keyboard layout, language, power profiles, night light, idle, lock screen, screenshots, screen recording, reminders, user-facing omarchy commands | `subskills/omarchy/SKILL.md` |
| Make a new Omarchy theme (palette + wallpapers) | `subskills/omarchy-make-theme/SKILL.md` |
| Make a shell plugin: bar widget, popup card, keyboard-driven panel | `subskills/omarchy-make-plugin/SKILL.md` |
| Make a new desktop app (C++/Qt Quick, CMake) | `subskills/omarchy-make-app/SKILL.md` |
| Make a browser game or 3D toy (three.js) for Game Vibes | `subskills/omarchy-make-game/SKILL.md` |
| Report an Omarchy bug, suggest a feature, or open a PR upstream | `subskills/omarchy-contribute/SKILL.md` |
| Diagnose a crash from a systemd-coredump core dump | `subskills/omarchy-diagnose-crash/SKILL.md` |