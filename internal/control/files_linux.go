//go:build linux && !android

package control

import (
	"context"
	"errors"
	"io/fs"
	"os"
	"os/exec"
	"path/filepath"
	"time"
)

func fileAction(action, path string) error {
	if !filepath.IsAbs(path) {
		return fs.ErrInvalid
	}
	info, err := os.Lstat(path)
	if err != nil {
		return err
	}
	if !info.Mode().IsRegular() {
		return fs.ErrInvalid
	}
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	switch action {
	case "reveal":
		return exec.CommandContext(ctx, "xdg-open", filepath.Dir(path)).Run()
	case "delete":
		// A headless session or filesystem may not support Trash. Never
		// fall back to unlinking the original result.
		if err := exec.CommandContext(ctx, "gio", "trash", "--", path).Run(); err != nil {
			return err
		}
		if _, err := os.Lstat(path); !errors.Is(err, fs.ErrNotExist) {
			return errors.New("result still present after trash operation")
		}
		return nil
	default:
		return fs.ErrInvalid
	}
}
