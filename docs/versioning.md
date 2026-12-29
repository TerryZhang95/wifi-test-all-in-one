# Versioning and local builds

The initial browser test established the **0.1.0** baseline. The first production release will be **1.0.0**. Before then, use the project's three-part convention below. It differs from strict Semantic Versioning because a third-number increment can introduce a feature.

## Choosing a product version

| Position | Meaning during development | When to change it |
| --- | --- | --- |
| Third | Delivered build | Increment once when changes merge into the default branch and ship in a new build. A delivery can include several commits and PRs. |
| Second | Stable development milestone | Increment when a related set of features works together and passes the milestone acceptance checks. Reset the third number to zero. |
| First | Production maturity | Move to 1.0.0 when the product is ready for its first formal release. Reset both lower numbers. |

For example, if 0.1.1 is the current delivered build, shipping the merged installers advances it to 0.1.2. A later delivery with upload optimizations advances it to 0.1.3. Shipping both changes together uses only 0.1.2. When a delivery also marks a stable milestone, advance directly to 0.2.0.

The same rule applies to fixes and performance improvements. A commit, PR, merge without delivery, documentation update or pre-merge preview alone leaves the product version unchanged. A repeat build of identical source uses a build revision. A private delivery qualifies when the changes have merged and a new build ships.

## Local workflow

1. Run the [build and verification commands](../README.md#build-from-source) locally. Record the reviewed commit, test evidence and limitations in the PR. Do not use GitHub Actions for this project.
2. Prepare the next version for the planned delivery and verify it against the merged source before shipping. Keep the server, API, documentation, tests and package labels consistent. Record any HTTP, CLI or measurement changes that affect compatibility or comparison with prior results.
3. Identify development builds with the short Git commit, for example `0.1.1+gabcdef1`. For a redistributed rebuild of the same commit, add a local revision and record its checksum. Use a monotonically increasing platform-specific installer revision for upgrades. Do not rely on the Git hash to order builds.
4. Build macOS and Windows packages locally from the same reviewed source. Keep one product version across platforms. Retain build evidence and checksums. Preserve published tags and artifacts.
5. Before declaring 1.0.0, verify real-device measurements, installation, upgrade and recovery on supported platforms. Document the public compatibility policy for subsequent releases.
