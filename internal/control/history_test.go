package control

import (
	"crypto/rand"
	"errors"
	"io/fs"
	"os"
	"path/filepath"
	"reflect"
	"testing"
	"time"

	"github.com/TerryZhang95/wifi-test-all-in-one/internal/iperf"
	"github.com/TerryZhang95/wifi-test-all-in-one/internal/network"
)

func record(at time.Time) snapshot {
	s := snapshot{Schema: 1, SavedAt: at, Note: "书房 · \n \"test\"", Snapshot: iperf.Snapshot{ID: rand.Text(), Run: 1, Phase: "complete", Spec: iperf.Spec{Role: "client", Protocol: "udp", Address: "127.0.0.1", Port: 5201, Direction: "both", Bitrate: 10, Duration: 5, Streams: 1, Runs: 1}}}
	s.FileName = filename(s.ID, at)
	return s
}

func TestHistoryLifecycle(t *testing.T) {
	t.Setenv("HOME", t.TempDir())
	h := newHistory()
	if p, err := h.list(""); err != nil || p.Records == nil || len(p.Records) != 0 {
		t.Fatal(p, err)
	}
	at := time.Now().UTC().Truncate(time.Second)
	var want []snapshot
	for i := 0; i < pageSize+2; i++ {
		s := record(at.Add(time.Duration(i)))
		if err := h.save(s); err != nil {
			t.Fatal(err)
		}
		want = append([]snapshot{s}, want...)
	}
	h = newHistory()
	a, err := h.list("")
	if err != nil || len(a.Records) != pageSize || a.Next != want[pageSize-1].ID {
		t.Fatal(err, len(a.Records), a.Next)
	}
	b, err := h.list(a.Next)
	if err != nil || b.Next != "" || !reflect.DeepEqual(append(a.Records, b.Records...), want) {
		t.Fatal("history gap", err)
	}
	s := want[0]
	file := filepath.Join(h.dir, s.FileName)
	if fi, err := os.Stat(file); err != nil || fi.Mode().Perm()&0077 != 0 {
		t.Fatal(fi, err)
	}
	if h.save(s) == nil {
		t.Fatal("overwrote result")
	}
	called := 0
	h.action = func(action, path string) error {
		called++
		if path != file {
			t.Fatalf("unexpected target %q", path)
		}
		if action == "delete" {
			if called == 2 {
				return fs.ErrPermission
			}
			return os.Rename(file, filepath.Join(t.TempDir(), "trashed"))
		}
		return nil
	}
	if h.apply("reveal", s.ID) != nil || !errors.Is(h.apply("delete", s.ID), fs.ErrPermission) {
		t.Fatal("file action failed")
	}
	if h.apply("delete", s.ID) != nil || !errors.Is(h.apply("delete", s.ID), fs.ErrNotExist) {
		t.Fatal("delete not isolated")
	}
	p, err := h.list("")
	if err != nil || !reflect.DeepEqual(p.Records, want[1:pageSize+1]) || called != 3 {
		t.Fatal("other files changed")
	}
}

func TestHistoryRejectsUnsafeOrBrokenFiles(t *testing.T) {
	h := &history{dir: t.TempDir(), action: func(string, string) error { t.Fatal("touched unsafe file"); return nil }}
	at := time.Now().UTC()
	a, b := record(at), record(at)
	if err := h.save(a); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink(filepath.Join(h.dir, a.FileName), filepath.Join(h.dir, b.FileName)); err != nil {
		t.Fatal(err)
	}
	bad := record(at)
	if err := os.WriteFile(filepath.Join(h.dir, bad.FileName), []byte("{"), 0600); err != nil {
		t.Fatal(err)
	}
	edited := record(at)
	edited.Spec.Runs = 9999999
	if err := h.save(edited); err != nil {
		t.Fatal(err)
	}
	for _, id := range []string{edited.ID, bad.ID, b.ID, "..", "../" + a.ID, a.FileName, ""} {
		if h.apply("delete", id) == nil {
			t.Fatal(id)
		}
	}
	p, err := h.list("")
	if err != nil || p.Skipped != 3 || len(p.Records) != 1 || p.Records[0].ID != a.ID {
		t.Fatal(p, err)
	}
	link := filepath.Join(t.TempDir(), "Results")
	if err := os.Symlink(h.dir, link); err != nil {
		t.Fatal(err)
	}
	h.dir = link
	if h.save(record(at)) == nil {
		t.Fatal("wrote through symlink")
	}
}

func TestPathChangeAndFailure(t *testing.T) {
	ms := 2.5
	c := roleTask{owner: &controller{history: &history{}}}
	c.current.StartedAt = time.Now()
	clock := iperf.PhaseClock{Run: 1, Direction: "upload", Phase: "running"}
	c.sample(network.Info{Path: "Wi-Fi", WiFi: &network.WiFi{RSSI: -56}}, clock)
	c.sample(network.Info{Path: "Ethernet"}, clock)
	s := record(time.Now()).Snapshot
	s.IdleMs = &ms
	s.Results = []iperf.Result{{LoadedMs: &ms}}
	view := c.enrich(s)
	if !view.PathChanged || view.IdleMs != nil || view.Results[0].LoadedMs != nil || s.Results[0].LoadedMs == nil || view.Path != "Ethernet" || len(view.WiFiSamples) == 0 || view.WiFiSamples[0].WiFi.RSSI != -56 {
		t.Fatal(view)
	}
	s.Spec.Address = "127.0.0.1"
	c.finish(s)
	if c.current.SaveError == "" || c.current.FileName != "" {
		t.Fatal("missing save error")
	}
}

func TestHistoryTenPerPageAndDeletedCursor(t *testing.T) {
	h := &history{dir: t.TempDir()}
	now := time.Now().UTC()
	var newest []snapshot
	for i := 0; i < 21; i++ {
		s := record(now.Add(time.Duration(i) * time.Second))
		if err := h.save(s); err != nil {
			t.Fatal(err)
		}
		newest = append([]snapshot{s}, newest...)
	}
	first, err := h.list("")
	if err != nil || len(first.Records) != 10 || first.Next != newest[9].ID {
		t.Fatalf("first page length %d, next %q, err %v", len(first.Records), first.Next, err)
	}
	// Saving another result must not shift the page boundary mid-navigation.
	if err := h.save(record(now.Add(time.Minute))); err != nil {
		t.Fatal(err)
	}
	second, err := h.list(first.Next)
	if err != nil || len(second.Records) != 10 || second.Next != newest[19].ID {
		t.Fatalf("second page length %d, next %q, err %v", len(second.Records), second.Next, err)
	}
	last, err := h.list(second.Next)
	if err != nil || len(last.Records) != 1 || last.Next != "" ||
		!reflect.DeepEqual(append(append(first.Records, second.Records...), last.Records...), newest) {
		t.Fatal("unstable history cursor or incorrect last page", err)
	}
	if err := os.Remove(filepath.Join(h.dir, newest[20].FileName)); err != nil {
		t.Fatal(err)
	}
	second, err = h.list(first.Next)
	if err != nil || len(second.Records) != 10 || second.Next != "" {
		t.Fatal("exactly 10 remaining records should have no next page", err)
	}
	if err := os.Remove(filepath.Join(h.dir, newest[9].FileName)); err != nil {
		t.Fatal(err)
	}
	if _, err = h.list(first.Next); !errors.Is(err, fs.ErrNotExist) {
		t.Fatal("stale cursor must not silently return a different page", err)
	}
}
