# Publishing v86_PC

v86_PC is a static site: HTML, JavaScript and WASM files. It has **no disk images and no
proprietary software**: each visitor loads their own disks in the page (they stay in the
browser). The site can go on GitHub Pages (this file) or on your own web server
(`scripts/build-dist.sh` makes `dist/`; copy its contents, with the hidden `.htaccess`).

## GitHub Pages

The workflow `.github/workflows/publish-web.yml` publishes the site at
`https://<user>.github.io/<repository>/`. Nothing compiled is committed: GitHub builds it.

**When it runs:** on every push to the `web_publish` branch, or by hand (Actions tab,
"Publish web site", "Run workflow"). Publishing is a deliberate step: bring `web_publish`
up to date with `master` when you want a new version online.

```bash
# 1. Locally, on master: the browser suites (GitHub does not run them).
node tests/browser/browser.test.js
node tests/automation/mcp.test.js

# 2. Bring web_publish up to master and push both
git checkout web_publish
git merge master                # or --ff-only when web_publish has no commits of its own
git push origin master web_publish
git checkout master
```

**What it does:** installs Rust (with the `wasm32-unknown-unknown` target), clang, Java,
make and wget; builds the core from the vendored v86 (`scripts/build-core.sh`); runs the
library, script, machine, run loop, sound and headless automation suites; assembles
`dist/` (`scripts/build-dist.sh`) and deploys it. If a test fails, nothing is published
and the site keeps the previous version. The browser suite and the MCP suite for the page
need Chrome: they do not run on GitHub, so run them locally first (step 1).

**Cache:** Closure Compiler (downloaded from Maven by v86's Makefile) and Cargo's
packages are cached; the key changes with v86's `Cargo.lock` and `Makefile`.

**One-time setup** (repository Settings):

1. Pages, "Build and deployment", Source: **GitHub Actions**. If it is still "Deploy from a
   branch", the deploy step fails (or Pages serves the branch as it is, without
   `build/out/`, and the core answers 404).
2. Environments, `github-pages` (made by step 1), "Deployment branches and tags": add
   `web_publish`. By default only the default branch may deploy, and the first run ends
   with "Branch web_publish is not allowed to deploy to github-pages".

**Following a run:** Actions tab, "Publish web site". The `build` job shows each step;
`deploy` gives the site's URL.

**If it fails:**

| Step | Likely cause |
|---|---|
| Set up Rust, Install build tools | GitHub or a package server is unreachable: rerun the job. |
| Build the core | Closure Compiler, Rust or Clang changed: reproduce with `scripts/build-core.sh` locally; the step prints the last lines of `build/make.log`. |
| A test suite | A real failure on `master`: fix it there. For a suspected flaky test, rerun once; if it passes, record it as flaky (`CLAUDE.md`). |
| Assemble dist/ | A disk image or ROM is in `web/`: remove it. |
| Deploy | One of the two one-time settings above is missing. |

**Differences from Apache:** `.htaccess` is ignored. GitHub Pages serves `.wasm` as
`application/wasm` and compresses responses; only the cache rules are lost (Pages caches
for about 10 minutes, so use a hard reload). The site lives under a subpath
(`/v86_PC/`); every path in the page is relative. Storage is per origin: what you keep on
`https://<user>.github.io` is separate from a local `http://127.0.0.1:8080`. Remote sync
(WebDAV) from `github.io` needs CORS headers on the WebDAV server, with the origin
`https://<user>.github.io` (no path).

## Before the site is public

SeaBIOS is LGPL v3 and the project is GPL v2: the site must say where the source code is
(`implementation/NOTES.md`, "Distribution").
