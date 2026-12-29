# Build versions

Every build identifies its source commit. Run `node tools/version.mjs` in the checkout, `./wifi-test --version` on an existing console build or open `/api/info` on the server. The command-line binary and the API also return the full Git revision. A normal build needs no Git installation on the device that runs it.

## Reading a version

In `0.1.2+g0123456789ab`, the first three numbers identify the product version. The suffix contains the first twelve digits of the Git commit in hexadecimal. Use the full revision for an exact checkout or to compare files. The example hash is illustrative.

- The first number changes for a major release. The first production release will be 1.0.0.
- The middle number changes for a stable development milestone.
- The last number advances once for every first-parent commit on main, including merges and documentation changes. Rebuilding a clean commit yields the same identifier. No additional version commit or tag is required.

The [numbering rule](../tools/version.mjs) counts first-parent steps from [the last 0.1.1 checkout](https://github.com/TerryZhang95/wifi-test-all-in-one/commit/63e8c2a39a701bf74bdee091a243584f53d07060). The next main commit is 0.1.2. A branch advances along its own first-parent history. A merge adds one mainline step regardless of how many branch commits it contains. Different branches and the eventual merge can share the numeric part, so use the complete identifier for build comparisons. Keep main history intact.

To start a new series, set the baseline to the main commit immediately before the milestone merge, select the new series and set the baseline patch offset to -1. The merge then produces patch zero. Keep that baseline fixed for the series.

## Building and reviewing

1. Use a full Git checkout. Follow the [source build](../README.md#build-from-source) after changing commits, including server-only changes. The web build writes the identity into the bundle embedded by Go.
2. A modified checkout produces a `.dirty` suffix. A checkout without the baseline in its first-parent history uses `dev` with a commit suffix if available. A source archive without Git uses `dev`. Fetch complete history to recover numbering in a shallow clone.
3. Review the current PR diff and its dependencies. Run the relevant tests locally and resolve blocking findings before merging the reviewed head. Retest if it changes. This repository does not rely on GitHub Actions.
4. Use [desktop packaging](../packaging/README.md) from the clean merged commit. Only distribute the main build as an upgrade. Keep checksums with its installers. Compare numeric versions for upgrade ordering, never hash prefixes.

A build identifier records source provenance. It does not guarantee identical installer bytes after rebuilding, publication, signing or hardware acceptance.
