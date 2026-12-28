# Versioning and local builds

The initial browser test established the **0.1.0** baseline. The first production release will be **1.0.0**. Before then, use the project's three-part convention below. It differs from strict Semantic Versioning because a third-number increment can introduce a feature.

## Choosing a product version

| Position | Meaning during development | When to change it |
| --- | --- | --- |
| Third | Accepted feature iteration | Increment once after a coherent feature and its tests pass review. Several commits or PRs can deliver one iteration. |
| Second | Stable development milestone | Increment when a related set of features works together and passes the milestone acceptance checks. Reset the third number to zero. |
| First | Production maturity | Move to 1.0.0 when the product is ready for its first formal release. Reset both lower numbers. |

For example, starting at 0.1.0, the Advanced controls could complete 0.1.1. The desktop installation experience on both platforms could complete 0.1.2. After integrated testing and stabilization, the whole set could become 0.2.0. The next feature would be 0.2.1. These examples do not reserve versions. Skip an extra iteration number when a feature and its milestone are accepted together.

Keep fixes within the current iteration. If an already distributed build needs a separate corrective delivery, identify it with a new build revision. Documentation, individual commits, PRs, dates and repeat builds do not advance the product version. A private preview, a Git tag or a change in repository visibility does not establish production readiness.

## Local workflow

1. Run the [build and verification commands](../README.md#build-from-source) locally. Record the reviewed commit, test evidence and limitations in the PR. Do not use GitHub Actions for this project.
2. At acceptance, choose the product version once for the complete change. Keep the server, API, documentation, tests and package labels consistent. Record any HTTP, CLI or measurement changes that affect compatibility or comparison with prior results.
3. Identify development builds with the short Git commit, for example `0.1.1+gabcdef1`. For a redistributed rebuild of the same commit, add a local revision and record its checksum. Use a monotonically increasing platform-specific installer revision for upgrades. Do not rely on the Git hash to order builds.
4. Build macOS and Windows packages locally from the same reviewed source. Keep one product version across platforms. Retain build evidence and checksums. Preserve published tags and artifacts.
5. Before declaring 1.0.0, verify real-device measurements, installation, upgrade and recovery on supported platforms. Document the public compatibility policy for subsequent releases.
