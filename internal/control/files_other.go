//go:build !darwin || !cgo || ios

package control

import "errors"

func fileAction(action, path string) error {
	return errors.New("Finder is unavailable")
}
