---
name: omarchy-skills
description: >
  Entry point for all Omarchy desktop skills, covering end-user customization
  (Hyprland, keybindings, monitors, themes, the bar, terminal config, default
  apps, software installs), custom Omarchy themes, shell plugins, desktop apps,
  browser games, bug reports to omacom/omarchy, and crash diagnosis from core
  dumps. Use for ANY Omarchy task instead of guessing. Read ROUTER.md in this
  skill directory and load the matching sub-skill before acting.
---

# Omarchy skills router

This skill routes an Omarchy task to one detailed sub-skill. Each sub-skill is
a folder under the `subskills/` directory beside this file, copied from Omarchy's
shipped skills.

## Rule

Read `ROUTER.md` beside this file. It maps tasks to sub-skill folders. Load
exactly one matching sub-skill. Read its `SKILL.md` with the read tool, then
follow its instructions. Resolve relative paths inside it against its own
folder. Do not guess Omarchy behavior without loading the sub-skill.

## When no sub-skill matches

Fall back to the `subskills/omarchy` sub-skill first. If the task is still
uncovered, use the `omarchy` command help (`omarchy` lists user-facing
commands) and read files under `~/.config/` before acting.