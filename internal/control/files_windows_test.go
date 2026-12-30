package control

import (
	"errors"
	"io/fs"
	"os"
	"path/filepath"
	"testing"
)

func TestWindowsFileActionScope(t *testing.T) {
	dir := t.TempDir()
	path := filepath.Join(dir, "测试 result.json")
	if err := os.WriteFile(path, []byte("{}"), 0600); err != nil {
		t.Fatal(err)
	}
	for _, tc := range []struct{ action, path string }{{"remove", path}, {"delete", dir}, {"delete", "relative.json"}} {
		if !errors.Is(fileAction(tc.action, tc.path), fs.ErrInvalid) {
			t.Fatal("accepted an invalid action or target")
		}
	}
	if _, err := os.Stat(path); err != nil {
		t.Fatal(err)
	}
	// Only opt in on a desktop test host. This leaves one disposable test
	// record in that user's Recycle Bin.
	if os.Getenv("WIFI_TEST_RECYCLE") != "1" {
		return
	}
	if err := fileAction("delete", path); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(path); !errors.Is(err, fs.ErrNotExist) {
		t.Fatalf("result still present: %v", err)
	}
}
