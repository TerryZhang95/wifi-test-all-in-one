# Build versions

A build from a clean checkout with the numbering baseline displays a three-part number such as `0.1.3`. The full Git commit is recorded separately. The installed program runs without Git.

| Where | Version | Exact commit |
| --- | --- | --- |
| Checkout | `node tools/version.mjs` | `git rev-parse HEAD` |
| Console executable | `./wifi-test --version` | `./wifi-test --revision` |
| Browser quick test server | `/api/info` field `version` | `/api/info` field `revision` |
| Installers | Filename and `build.json` field `version` | Output directory and `build.json` field `revision` |

## Reading a version

- The first number changes for a major release. The first production release will be 1.0.0.
- The middle number changes for a stable development milestone.
- The last number advances once for every first-parent commit on main, including merges and documentation changes. Rebuilding a clean commit yields the same identifier. No additional version commit or tag is required.

The [numbering rule](../tools/version.mjs) counts first-parent steps from [the last 0.1.1 checkout](https://github.com/TerryZhang95/wifi-test-all-in-one/commit/63e8c2a39a701bf74bdee091a243584f53d07060). The next main commit is 0.1.2. A branch advances along its own first-parent history. A merge adds one mainline step regardless of how many branch commits it contains. Different branches and the eventual merge can share the numeric part, so compare the full revisions to identify the source. Keep main history intact.

For maintainers starting a new series, set the baseline to the main commit immediately before the milestone merge, select the new series and set the baseline patch offset to -1. The merge then produces patch zero. Keep that baseline fixed for the series.

## Check a local build

Follow the [source build](../README.md#build-from-source) after switching commits, including server-only changes. The web build writes `web/dist/build.json`, which Go embeds in the executable.

| Checkout | Result | How to get a numbered package |
| --- | --- | --- |
| Full history, clean working tree | Numeric version and full revision | Rebuild the web bundle after changing commits. |
| Modified files or untracked files visible to Git | Version ends in `.dirty` | Check `git status --short` and commit intended changes or use a clean clone. |
| Shallow clone missing the baseline | `dev` and the current revision | Run `git fetch --unshallow` to fetch the missing history. |
| Source archive without Git | `dev` and an empty revision | Clone the project with Git. |

After building the frontend, run `node tools/version.mjs --check` to verify that the bundle matches the current clean, numbered checkout. The check rejects a changed revision even if the numeric version is identical.

## Distribution builds

Maintainers review the final changes and their dependencies, run the relevant [local checks](../CONTRIBUTING.md#check-your-change) and retest affected paths if the branch changes. Build [Apple Silicon installers](../packaging/README.md) for distribution from the clean merged commit on `main`. Keep the generated manifest and checksums with the installer. Compare numeric versions for upgrade ordering.

## Apple Silicon package identity

The build calls `node tools/version.mjs --record REVISION PKG` with one arm64 installer. The recorder compares the clean checkout and web bundle with the requested revision, then checks the filename, package metadata and app's Info.plist.

The output directory is `bin/installers/<full Git revision>/`. In `build.json`, `version` and `revision` identify WiFi Test. The `goVersion` field records the compiler version read from the packaged launcher. The `sha256` map and checksum file cover the single installer. The separate `iperf3` object records the engine version, source URL, source archive digest, license digest and SHA-256 of the signed executable extracted from that package. The engine version follows [ESnet's release](../packaging/iperf3.json) independently of the app version. Earlier desktop builds retain their original manifests.

A build identifier records source provenance. It does not guarantee identical installer bytes after rebuilding, publication, signing or hardware acceptance.
