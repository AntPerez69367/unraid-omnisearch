# Changelog

Versions are release dates (`YYYY.MM.DD`, with a letter for a second release on one day): Unraid compares
plugin versions as text. Each release's section becomes its change notes in Unraid's plugin manager.

## 2026.12.15

- Internal: moved the Community Applications listing file to `plugins/`. No change to the plugin.

## 2026.12.14

- Added change workflow for automating releases and changelogs.
- Added missing PluginAuthor

## 2026.12.11a

- Fixed: the Plugins page was blurred and could not be clicked. The search box used the id that Unraid gives
  to the plugin's row on that page.
- The Plugins page shows a description of Omnisearch and a link to its support page.
- The result of an action shows in a bar with an icon: green when it worked, orange for a warning, red
  for an error. A message that the action worked goes away after 5 seconds; warnings and errors stay.
- Fixed: while a VM ignored Stop (Unraid waits up to 30 seconds), Force stop did nothing and the "Wait"
  message went away. Force stop now works at once, and the message stays until the result.
- Stop and Force stop ask in their row instead of a browser dialog: the row turns into the question.
  Push Enter (or click the action's button) to continue; push Esc (or click ×) to cancel.

## 2026.12.11

Initial release. Installs on Unraid 7.0.0 or later; tested on Unraid 7.3.4. Bug reports are accepted for 7.3.4 and later.

- Global search on every webGui page: push Ctrl+Space to open a search box, type, and push Enter.
- Searches Docker containers, VMs, user shares, array disks and pools, users, and webGui pages. A translated page
  is also found by its English name. Pages that Unraid hides from its menu are not found.
- Container actions from the search box: Open WebUI, Logs, Console, Start, and Stop.
- VM actions: Console, Start, Start with console, Stop, Force stop, Resume (a paused VM), and Edit.
- Shares and disks: open the settings or device page, or browse the files. Users: open the Edit User page.
- Favorites: click the star on a result. Push Alt+↑ or Alt+↓ to move a favorite. Favorites are saved on the
  flash drive, so all browsers show the same list. The first list comes from Unraid's Favorites tab.
- Recent: the last 5 items that you opened, saved in the browser.
- Settings (Settings → User Utilities → Omnisearch): the keyboard shortcut, with warnings for shortcuts that
  replace a browser or Unraid function; which lists show when the search box is empty, and their order.
- The search box opens at once from a browser cache, and gets the current data in the background.
- Colors follow the Unraid theme (white, black, azure, and gray).
- Ready for translation.
