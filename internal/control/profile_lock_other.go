//go:build !darwin && (!linux || android)

package control

import "os"

// On other platforms, profiles are serialized within the process by profileMu.
func lockProfiles(*os.Root) (func(), error) { return func() {}, nil }
