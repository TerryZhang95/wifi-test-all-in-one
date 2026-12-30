//go:build !darwin

package control

import "os"

// Outside macOS, profiles are serialized within the process by profileMu.
func lockProfiles(*os.Root) (func(), error) { return func() {}, nil }
