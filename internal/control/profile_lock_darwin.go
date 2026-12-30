//go:build darwin

package control

import (
	"os"
	"syscall"
)

// Two Mac app instances may use separate dashboard ports but share profiles.
func lockProfiles(dir *os.Root) (func(), error) {
	f, err := dir.Open(".")
	if err != nil {
		return nil, err
	}
	if err = syscall.Flock(int(f.Fd()), syscall.LOCK_EX|syscall.LOCK_NB); err != nil {
		f.Close()
		return nil, errProfileConflict
	}
	return func() { f.Close() }, nil
}
