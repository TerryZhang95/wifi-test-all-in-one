// Package version reads the build identity bundled with the web client.
package version

import (
	"encoding/json"
	"io/fs"
	"runtime/debug"
	"strings"
)

type Info struct {
	Version  string `json:"version"`
	Revision string `json:"revision"`
}

// Read also handles a standalone test fixture without bundled metadata.
func Read(root fs.FS) Info {
	build, _ := debug.ReadBuildInfo()
	return read(root, build)
}

func read(root fs.FS, build *debug.BuildInfo) Info {
	var info Info
	data, err := fs.ReadFile(root, "build.json")
	if err != nil || json.Unmarshal(data, &info) != nil || info.Version == "" {
		return Info{Version: "dev"}
	}
	// Plain Go builds may reuse an older asset bundle. Never label these
	// with a clean release identity when the Go toolchain detected a mismatch.
	if build != nil {
		for _, setting := range build.Settings {
			switch setting.Key {
			case "vcs.revision":
				if setting.Value != info.Revision {
					return Info{Version: "dev", Revision: setting.Value}
				}
			case "vcs.modified":
				if setting.Value == "true" && !strings.HasSuffix(info.Version, ".dirty") {
					info.Version += ".dirty"
				}
			}
		}
	}
	return info
}
