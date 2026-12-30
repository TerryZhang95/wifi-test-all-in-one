//go:build (!darwin || !cgo || ios) && !windows

package control

import "errors"

func fileAction(action, path string) error {
	return errors.New("Finder is unavailable")
}
