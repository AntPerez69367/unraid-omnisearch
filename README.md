# Omnisearch for Unraid

A Spotlight-style search for the Unraid webGui. Push **Ctrl+Space** on a webGui page.
The page becomes dark and a search box opens. Type to find a container, a VM, a share, a disk, a user,
or a settings page. You can also start or stop a container or a VM from the search box.

![Searching for adminer, stopping the container, and starting it again](images/demo.gif)

## Install

- **Community Applications** (when the listing is approved): on the **Apps** tab, search for *Omnisearch*,
  then click **Install**.
- **Manual:** on the **Plugins** tab, open **Install Plugin**, paste this URL, then click **Install**:

  ```
  https://raw.githubusercontent.com/perez-anthony-j/unraid-omnisearch/main/omnisearch.plg
  ```

Omnisearch installs on Unraid 7.0 or later. It is tested on Unraid 7.3.4. Updates show on the **Plugins** tab.
To remove Omnisearch, click **Remove** on the **Plugins** tab. This also deletes your favorites and settings
(`/boot/config/plugins/omnisearch/`). To keep them, copy `favorites.json` and `omnisearch.cfg` from that folder first.

## Support

Report a bug or ask for a feature in [GitHub issues](https://github.com/perez-anthony-j/unraid-omnisearch/issues).
Bug reports are accepted for Unraid 7.3.4 and later only. Write your Unraid version and the steps that cause the problem.

## Using it

![Searching for "docker": pages and containers, with the actions of the selected container](images/screenshot-1.png)

| Key | Function |
|---|---|
| Ctrl+Space | Opens or closes the search box |
| ↑ ↓ | Selects a result |
| ← → | Selects an action for the result (put the cursor at the end of the text first) |
| Enter | Does the selected action (the first action if you do not select one) |
| Esc, or click outside the box | Closes the search box |

Omnisearch finds:

| Item | Actions |
|---|---|
| Docker containers | Open WebUI, Logs, Console, Start, Stop |
| VMs | Console, Start, Start with console, Stop, Force stop, Resume (a paused VM), Edit |
| User shares | Open (share settings), Browse |
| Array disks, pools and the boot device | Open (device page), Browse |
| Users | Open (Edit User) |
| webGui pages | Open. A page that Unraid hides from its menu (for example the VM pages when VMs are off) is not found. |

Before Omnisearch stops a container or a VM, its row turns into a question. Push Enter to continue, or Esc to cancel.

### Favorites

![The empty search box: favorites, then recently opened items](images/screenshot-2.png)

When the search box is empty, it shows your favorites. The first favorite is selected,
so the shortcut and then Enter opens it.

- To add or remove a favorite, click the star on a result.
- To move a favorite, select it and push Alt + ↑ or Alt + ↓.
- If a container is removed, its favorite shows "Not found". Click the star to remove it.

The list is in `/boot/config/plugins/omnisearch/favorites.json`. All browsers use the same list.
On first use, Omnisearch copies the pages from the Unraid Favorites tab into the list.

### Recent

Under the favorites, the empty search box shows the last 5 items that you opened.
Favorites are not shown again in Recent. To empty the list, click **Clear**.

Recent items are kept in the browser (localStorage), not on the flash drive.
Each browser has its own list. This prevents many small writes to the Unraid flash device.

### Settings for the lists

On **Settings → User Utilities → Omnisearch**:

| Setting | Control | Function |
|---|---|---|
| Keyboard shortcut | Click, then push the new keys | Opens and closes Omnisearch. |
| Display order | List: eye (show / hide), up and down arrows | The lists that show in an empty search box, and their order. Enter in an empty search box opens the first item of the top list. A hidden list keeps its position. Hiding Favorites also removes the stars (the saved favorites stay). Hiding Recent stops the record of opened items. |

To change the shortcut, open **Settings → User Utilities → Omnisearch**, or click the cog in the search box.
Click the shortcut, then push the new keys. Click **Apply**. The new shortcut operates after the page loads again.

The page does not let you use shortcuts that the browser keeps (Ctrl+T, Ctrl+W, and others).
It shows a warning if a shortcut replaces a different function, for example Ctrl+K (Unraid GUI Search) or Ctrl+F (Find).
The setting is in `/boot/config/plugins/omnisearch/omnisearch.cfg`, for example `HOTKEY="alt+space"`.

## Contributing

Pull requests are welcome. Before you open one:

- Run `npm test` in `tests/` (see [Tests](#tests)). Add a test for a new source or action.
- Treat names, links and icons from containers, VMs and plugins as hostile (see [Adding a search source](#adding-a-search-source)).

## Layout

```
src/                     the plugin; installed to /usr/local/emhttp/plugins/omnisearch/
  OmnisearchButton.page  Menu="Buttons": included on every webGui page; loads the JS/CSS
  Omnisearch.page        Settings → User Utilities → Omnisearch (/Settings/Omnisearch)
  default.cfg            default settings (overridden by /boot/config/plugins/omnisearch/omnisearch.cfg)
  include/index.php      builds the search list as JSON: reads Unraid's state, runs the sources, adds the favorites
  include/lib-sources.php    one function per source; each turns Unraid's data into search items
  include/favorites.php  POST add / remove / move a favorite
  include/lib-favorites.php  favorites storage (load, save, id check, lock)
  include/lib-settings.php   list order and show/hide settings
  include/lib-i18n.php   translated strings, and installing a language file
  javascript/omnisearch.js   hotkey, overlay, fuzzy matching, actions
  styles/omnisearch.css  overlay and settings page styles
  README.md              the description on Unraid's Plugins page
translations/            en_US.json (all English text) and <locale>.json translations
tools/build-translations.mjs  generates strings.json and Unraid language files at build time
tools/collect-changes.sh  moves the notes in changes/ into a new section of CHANGELOG.md (used by the release)
changes/                 one .md file per pull request: its change notes for the next release
justfile                 the commands below as `just` recipes; `just` lists them
tests/                   npm test (overlay, translations, favorites, sources); npm run test:unraid on the server
omnisearch.plg.in        plugin installer template (build.sh fills in version, SHA-256 and change notes)
build.sh                 makes archive/omnisearch-<version>.txz and archive/omnisearch.plg
CHANGELOG.md             change notes; build.sh needs a section for the version
.github/workflows/test.yml     runs npm test and a trial build on every push and pull request
.github/workflows/change-file.yml  fails a pull request that adds no file to changes/
.github/workflows/release.yml  run by hand: writes the CHANGELOG.md section, builds, tags and publishes a release
dev-sync.sh              copies src/ into the live webGui for quick testing (lost at reboot)
install-local.sh         builds and installs the plugin properly from the local package
```

## Developing

`dev-sync.sh`, `build.sh` and the tests need Node 18 or later on the machine that runs them
(on the Unraid server too, for `dev-sync.sh`). The tests also need PHP 8.

```bash
./dev-sync.sh            # copy into /usr/local/emhttp/plugins/omnisearch, then reload the browser
./dev-sync.sh remove     # take it out again

# test the index without a browser:
cd /usr/local/emhttp && DOCUMENT_ROOT=$PWD php /usr/local/emhttp/plugins/omnisearch/include/index.php | head -c 600
```

### Tests

`npm test` runs anywhere with Node 18+ and PHP 8 (the release workflow runs it before every release):

- `tests/overlay.test.js` runs the real `omnisearch.js` in jsdom against a fake server: cache and refresh,
  prefill, optimistic favorites and resync, search ranking, hotkeys, container and VM actions, Recent,
  translated strings, and hostile names, links and icons.
- `tests/translations.test.js` covers the translation generator: output, and each refusal.
- `tests/sources.test.php` runs each source on simulated Unraid data (pages and `Cond=`, containers, VMs, shares,
  disks and pools, users), and checks that every label and status string exists.
- `tests/favorites.test.php` covers favorites storage (ids, seeding, damaged file, parallel updates), the list
  settings, the settings page text against `en_US.json`, and installing a language file.

`npm run test:unraid` adds three checks that need an Unraid server: Unraid's own `_()` finds every generated
translation key; every Unraid function, libvirt method, page and VM command that Omnisearch uses exists
(`tests/unraid-api.test.php`: run it on each release before you add it to the tested releases); and the
overlay suite passes with Unraid's jQuery build.

```bash
cd tests && npm ci && npm test
npm run test:unraid            # on the Unraid server
```

### Browser cache

The search list and favorites are kept in localStorage (`omnisearch.index.v2`). Omnisearch draws from it at once
when it opens, then gets the current data from the server and redraws only if something changed.
Star changes show at once. If a save fails, Omnisearch takes the list from the server when no other change is in progress.
If it cannot get that list, it shows the last list that the server confirmed.
If a source fails, the browser keeps its cached items of that type.
In a browser without a cache, Omnisearch fills the cache once after the first page load, when the page is idle.
With a cache, nothing is fetched until Omnisearch opens. Change the cache key if the item format changes.

### Adding a search source

Write a function in `include/lib-sources.php` that turns Unraid's data into items, test it in
`tests/sources.test.php`, and add it to `$sources` in `include/index.php` under its item type. Each item:

```php
['type' => 'share', 'id' => 'share:media', 'title' => 'media', 'subtitle' => 'Share',
 'icon' => 'fa-folder-o', 'url' => '/Shares/Share?name=media',
 'actions' => [omni_action('open', 'open'), omni_action('browse', 'browse', ['url' => '/Shares/Browse?dir=/mnt/user/media'])]]
```

An action does one of these, so a new source needs no change in `omnisearch.js`:

| Field | Does |
|---|---|
| `url` (or none: the item's `url`) | Opens the link. `newTab: true` opens it in a new tab. |
| `terminal` | Opens Unraid's terminal: `['docker', name, '.log' or shell]` |
| `docker` | Sends `start` or `stop` to Unraid's `Events.php`, with the item's `cid` |
| `vm` | Sends a command (`domain-start`, ...) to Unraid's `VMajax.php`, with the item's `uuid` |

Two more fields:

- `confirm`: a string key. Before it runs the action, Omnisearch turns the row into this question (title
  line). The subtitle line shows the string `<confirm>Detail` if it exists, else how to answer.
- `msg`: the prefix of the status strings, if it is not the id. A `docker` or `vm` action shows the strings
  `<prefix>Wait`, `<prefix>Done` and `<prefix>Failed` (Start with console uses the `vmStart...` strings).

A type that needs a service is in `OMNI_SERVICES` (`lib-sources.php`), with the service's pid file. If the
service is not running, the type is `unavailable`, and it needs a `<type>Unavailable` string.
`tests/sources.test.php` checks that all these strings exist.

If a source can fail, let it throw: the index logs it, returns the other sources, and lists the type in `failed`.

Names, descriptions, icons and links come from container templates, VM definitions and plugins, so treat them
as hostile. The browser sets text only with `.text()`, follows only `http(s)://` links and paths on the server,
shows only image URLs and plain icon classes as icons, and opens only the Docker terminal. Build URLs with
`omni_query()`. Do not pass names to a shell.

### Notes on the webGui

- Styles: every color comes from the `--omni-*` tokens at the top of `omnisearch.css`, which map to
  Unraid 7 theme variables (white, black, azure and gray all define them). Use no literal colors elsewhere.
- Names: every class and id is prefixed (`omni-`, `omnisearch-settings-`): Unraid's base styles use plain
  names (`span.warn`, `.error`) that would otherwise apply to ours.
- Defaults live only in `default.cfg`: `parse_plugin_cfg()` merges it under the saved settings.
- Favorites requests can run in parallel PHP workers, so `omni_fav_update()` holds a lock (in `/var/run`, not the flash drive).
- POSTs from the page get `csrf_token` added automatically (`$.ajaxPrefilter` in the webGui).
- Container start and stop reuse Unraid's own `dynamix.docker.manager/include/Events.php`,
  which expects the container **ID**.
- `DockerClient.php` and `libvirt_helpers.php` must be loaded at file scope: they set globals their functions read.
- The page list uses Unraid's own `build_pages()` and `page_enabled()`, with the state that `template.php` loads,
  so a page's `Cond=` hides it here as in the menu. Some `Cond=` expressions run commands; this is most of the
  time that `index.php` takes (about 0.75 s), which the browser cache hides.
- VM actions reuse `dynamix.vm.manager/include/VMajax.php`, as the VMs tab does.
- `DockerTemplates::getAllInfo()` resolves WebUI URLs (`[IP]`, `[PORT:x]`) and icons like the Docker tab.

### Translations

Omnisearch is ready for translation; it ships in English only.

- `translations/en_US.json` holds all English text, in sections (`searchBox`, `pages`, `containers`, `vms`, `shares`,
  `disks`, `users`, `favoritesFile`, `settingsPage`, `help`). Code refers to the keys; the settings page keeps its English inline in `_( )_` markers,
  and `npm test` checks that they match.
- To add a language, copy `en_US.json` to `<locale>.json` (for example `de_DE.json`) and translate the values.
  Leave out any key: it shows in English. Keep the `%1`/`%2` placeholders.
- `build.sh` and `dev-sync.sh` run `tools/build-translations.mjs`. It writes `include/strings.json` (English) and
  `languages/<locale>/omnisearch.txt` (Unraid's format) into the package, and stops on unknown keys, missing
  placeholders, or invalid JSON.
- Unraid reads translations only from `/usr/local/emhttp/languages/<locale>/`, a folder its language packs own.
  When that language pack is installed, Omnisearch copies its file there on page load and deletes Unraid's
  cached copy (`omnisearch.dot`) after an update. It never creates the folder.
- Page titles use the language files of their tab, as in Unraid's menus. A translated page is also found by its English name.

## Releasing

Every pull request adds a change file: `just change` creates `changes/<branch name>.md` with a line of boilerplate
(`just change <name>` uses another name). Replace the boilerplate with the notes as they must show in Unraid, as one or
more `- ` list items. A pull request fails the `Change file` check if it has no change file, or if one of its change files is empty or still
has the boilerplate.

To release, run `just release` (or run the `Release` workflow on `main` from the Actions tab). The workflow
(`.github/workflows/release.yml`):

1. Runs the tests.
2. Chooses the version: the date in New York, `YYYY.MM.DD`, with a letter for a second release on one day (`2026.12.11a`).
3. Moves the notes from `changes/` into a new `## <version>` section of `CHANGELOG.md`, in file name order.
4. Runs `build.sh`, commits `CHANGELOG.md` and `omnisearch.plg` as `Release <version>`, and tags that commit.
5. Publishes a GitHub Release with the package (`omnisearch-<version>.txz`) and `omnisearch.plg`, then pushes the commit to `main`.

Unraid installs and updates from `https://raw.githubusercontent.com/perez-anthony-j/unraid-omnisearch/main/omnisearch.plg`;
the `.plg` downloads the package from the Release and checks its SHA-256.

- The workflow stops if `changes/` is empty.
- The push to `main` uses the repository secret `RELEASE_TOKEN`: a fine-grained personal access token for this repository with Contents: Read and write.
- If `main` changes while the workflow runs, the last push fails: delete the tag and the Release, then run it again.
- `just build` builds the latest version in `CHANGELOG.md` locally into `archive/` (Node required); `just install` builds and installs it on this server.
- The repository uses SHA-256 object names, so the workflow checks out with `git` instead of `actions/checkout`.

## Community Applications

- `ca_profile.xml` (repository root, required by CA): the profile shown for this repository.
- `plugins/omnisearch.xml`: the plugin's CA listing. It points to `omnisearch.plg` on `main`, so releases need no change here.
- `images/omnisearch.png`: the icon (256 × 256).

Before submitting at https://ca.unraid.net/submit/new, run its Validate and Scan steps on this repository.
Do not rename or transfer the repository after it is listed.

## Roadmap

- Sources: plugins, FolderView folders, individual settings fields
  (Unraid's GUI Search parses these from `.page` files: see `dynamix.gui.search/include/exec.php`).
- Cache the page list (it only changes when plugins are installed or updated).

## License

MIT. See [LICENSE](LICENSE).
