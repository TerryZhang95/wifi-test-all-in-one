# Sample Gate · 03 采样窗口

Use the same two-color mark across apps. Keep both corners and all four bars.

| Asset | Use |
| --- | --- |
| [SVG master](../../web/src/wifi.svg) | Scalable square artwork shared with the dashboard. Use the app's own accessible label when embedding it. |
| [SampleGate.png](SampleGate.png) | 1024 × 1024 square artwork for platforms that apply their own mask. |
| [SampleGate.icns](SampleGate.icns) | macOS app icon with transparent margins and rounded corners. Copy to the app's Resources folder and set `CFBundleIconFile` to `SampleGate.icns` before signing. |
| [Small favicon](../../web/src/favicon.svg) | Browser tab at 16 px with adjusted spacing. |

To regenerate both PNG and ICNS from the SVG, run `swift packaging/app-icon.swift` from the repository root on macOS with Xcode Command Line Tools. Check both the smallest and largest representations before committing. The normal app build uses these prebuilt assets.
