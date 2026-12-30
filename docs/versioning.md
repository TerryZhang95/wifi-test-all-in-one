# Build versions

A clean build displays a three-part number such as `0.1.3`. The full Git commit is recorded separately. The installed program needs no Git installation.

| Where | Version | Exact commit |
| --- | --- | --- |
| Checkout | `node tools/version.mjs` | `git rev-parse HEAD` |
| Console executable | `./wifi-test --version` | `./wifi-test --revision` |
| Running server | `/api/info` field `version` | `/api/info` field `revision` |
| Installers | Filename and `build.json` field `version` | Output directory and `build.json` field `revision` |

## Reading a version

- The first number changes for a major release. The first production release will be 1.0.0.
- The middle number changes for a stable development milestone.
- The last number advances once for every first-parent commit on main, including merges and documentation changes. Rebuilding a clean commit yields the same identifier. No additional version commit or tag is required.

The [numbering rule](../tools/version.mjs) counts first-parent steps from [the last 0.1.1 checkout](https://github.com/TerryZhang95/wifi-test-all-in-one/commit/63e8c2a39a701bf74bdee091a243584f53d07060). The next main commit is 0.1.2. A branch advances along its own first-parent history. A merge adds one mainline step regardless of how many branch commits it contains. Different branches and the eventual merge can share the numeric part, so compare the full revisions to identify the source. Keep main history intact.

To start a new series, set the baseline to the main commit immediately before the milestone merge, select the new series and set the baseline patch offset to -1. The merge then produces patch zero. Keep that baseline fixed for the series.

## Building and reviewing

1. Use a full Git checkout. Follow the [source build](../README.md#build-from-source) after changing commits, including server-only changes. The web build writes the identity into the bundle embedded by Go.
2. A modified checkout produces a `.dirty` suffix. A checkout without the baseline in its first-parent history uses `dev` and retains the full revision when available. A source archive without Git uses `dev`. Fetch complete history to recover numbering in a shallow clone. Packaging rejects dirty, unnumbered or mismatched builds.
3. Review the current PR diff and its dependencies. Run the relevant tests locally and resolve blocking findings before merging the reviewed head. Retest if it changes. This repository does not rely on GitHub Actions.
4. Use [Apple Silicon packaging](../packaging/README.md) from the clean merged commit. Only distribute the main build as an upgrade. Keep the generated manifest and checksums with the installer. Compare numeric versions for upgrade ordering.

## Apple Silicon package identity

The build calls `node tools/version.mjs --record REVISION PKG` with one arm64 installer. The recorder compares the clean checkout and web bundle with the requested revision, then checks the filename, package metadata and app's Info.plist. A different commit with the same numeric version fails this check.

The output directory is `bin/installers/<full Git revision>/`. In `build.json`, `version` and `revision` identify WiFi Test. The `goVersion` field records the compiler version read from the packaged launcher. The `sha256` map and checksum file cover the single installer. The separate `iperf3` object records the engine version, source URL, source archive digest, license digest and SHA-256 of the signed executable extracted from that package. The engine version follows [ESnet's release](../packaging/iperf3.json) independently of the app version. Earlier desktop builds retain their original manifests.

A build identifier records source provenance. It does not guarantee identical installer bytes after rebuilding, publication, signing or hardware acceptance.
