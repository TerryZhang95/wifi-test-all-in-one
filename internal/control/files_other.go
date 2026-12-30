//go:build (!darwin || !cgo || ios) && !windows && (!linux || android)

package control

import "errors"

func fileAction(action, path string) error {
	return errors.New("Finder is unavailable")
}
