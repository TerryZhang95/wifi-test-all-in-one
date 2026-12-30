//go:build linux && !android

package control

import (
	"errors"
	"os"
	"os/exec"
	"path/filepath"
	"testing"
	"time"
)

func TestLinuxHistoryLocation(t *testing.T) {
	home, data := t.TempDir(), t.TempDir()
	t.Setenv("HOME", home)
	for _, base := range []string{"", "relative", data} {
		t.Setenv("XDG_DATA_HOME", base)
		want := filepath.Join(home, ".local", "share", "wifi-test")
		if base == data {
			want = filepath.Join(data, "wifi-test")
		}
		if got := newHistory().dir; got != filepath.Join(want, "Results") {
			t.Fatalf("XDG_DATA_HOME=%q: %q", base, got)
		}
	}
	t.Setenv("XDG_DATA_HOME", "")
	t.Setenv("HOME", "relative")
	if got := newHistory().dir; got != "" {
		t.Fatalf("unsafe fallback: %q", got)
	}
}

func TestLinuxProfileLock(t *testing.T) {
	if os.Getenv("WIFI_TEST_PROFILE_CONTENDER") == "1" {
		if _, err := newHistory().profiles("save-profile", sampleProfile("second")); !errors.Is(err, errProfileConflict) {
			t.Fatalf("concurrent update: %v", err)
		}
		return
	}
	isolateHistory(t)
	h := newHistory()
	if _, err := h.profiles("save-profile", sampleProfile("first")); err != nil {
		t.Fatal(err)
	}
	dir, err := os.OpenRoot(filepath.Join(os.Getenv("XDG_DATA_HOME"), "wifi-test"))
	if err != nil {
		t.Fatal(err)
	}
	defer dir.Close()
	unlock, err := lockProfiles(dir)
	if err != nil {
		t.Fatal(err)
	}
	cmd := exec.Command(os.Args[0], "-test.run=^TestLinuxProfileLock$")
	cmd.Env = append(os.Environ(), "WIFI_TEST_PROFILE_CONTENDER=1")
	out, err := cmd.CombinedOutput()
	unlock()
	if err != nil {
		t.Fatalf("competing process: %v %s", err, out)
	}
	if rows, err := h.profiles("save-profile", sampleProfile("second")); err != nil || len(rows) != 2 {
		t.Fatal(rows, err)
	}
}

func TestLinuxFileActions(t *testing.T) {
	bin := t.TempDir()
	t.Setenv("PATH", bin)
	t.Setenv("XDG_DATA_HOME", filepath.Join(t.TempDir(), "data with spaces 中文"))
	h := newHistory()
	s := record(time.Now())
	if err := h.save(&s); err != nil {
		t.Fatal(err)
	}
	path := filepath.Join(h.dir, s.FileName)
	// Neither absent desktop tools nor an unavailable Trash may destroy data.
	if h.apply("delete", s.ID) == nil || h.apply("reveal", s.ID) == nil {
		t.Fatal("reported success without desktop tools")
	}
	args := filepath.Join(bin, "args")
	t.Setenv("ARG_FILE", args)
	for _, tool := range []string{"xdg-open", "gio"} {
		script := "#!/bin/sh\nprintf '%s\\n' \"$@\" > \"$ARG_FILE\"\n"
		if tool == "gio" {
			script += "exit 1\n"
		}
		if err := os.WriteFile(filepath.Join(bin, tool), []byte(script), 0700); err != nil {
			t.Fatal(err)
		}
	}
	if err := h.apply("reveal", s.ID); err != nil {
		t.Fatal(err)
	}
	if got, err := os.ReadFile(args); err != nil || string(got) != h.dir+"\n" {
		t.Fatalf("xdg-open arguments: %q %v", got, err)
	}
	if err := h.apply("delete", s.ID); err == nil {
		t.Fatal("ignored failed trash operation")
	}
	if got, err := os.ReadFile(args); err != nil || string(got) != "trash\n--\n"+path+"\n" {
		t.Fatalf("gio arguments: %q %v", got, err)
	}
	if p, err := newHistory().list(""); err != nil || len(p.Records) != 1 || p.Records[0].ID != s.ID {
		t.Fatalf("lost original result: %+v %v", p, err)
	}
	// A helper that returns zero without moving the result is not a success.
	gio := filepath.Join(bin, "gio")
	if err := os.WriteFile(gio, []byte("#!/bin/sh\nexit 0\n"), 0700); err != nil {
		t.Fatal(err)
	}
	if err := h.apply("delete", s.ID); err == nil {
		t.Fatal("reported a successful move while the result still exists")
	}
}
