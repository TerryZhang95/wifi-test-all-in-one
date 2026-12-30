package control

import (
	"crypto/rand"
	"encoding/json"
	"errors"
	"io/fs"
	"os"
	"path/filepath"
	"reflect"
	"runtime"
	"strconv"
	"strings"
	"sync"
	"syscall"
	"testing"
	"time"

	"github.com/TerryZhang95/wifi-test-all-in-one/internal/iperf"
	"github.com/TerryZhang95/wifi-test-all-in-one/internal/network"
)

func isolateHistory(t *testing.T) {
	t.Helper()
	dir := t.TempDir()
	for _, key := range []string{"HOME", "APPDATA", "XDG_DATA_HOME"} {
		t.Setenv(key, dir)
	}
}

func record(at time.Time) snapshot {
	return snapshot{Schema: 1, SavedAt: at, Note: "书房 · \n \"test\"", Snapshot: iperf.Snapshot{ID: rand.Text(), Run: 1, Phase: "complete", Spec: iperf.Spec{Role: "client", Protocol: "udp", Address: "127.0.0.1", Port: 5201, Direction: "both", Bitrate: 10, Duration: 5, Streams: 1, Runs: 1}}}
}

func TestHistoryLifecycle(t *testing.T) {
	isolateHistory(t)
	h := newHistory()
	if p, err := h.list(""); err != nil || p.Records == nil || len(p.Records) != 0 {
		t.Fatal(p, err)
	}
	at := time.Now().UTC().Truncate(time.Second)
	var want []snapshot
	for i := 0; i < pageSize+2; i++ {
		s := record(at.Add(time.Duration(i)))
		if err := h.save(&s); err != nil {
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
	if fi, err := os.Stat(file); err != nil || runtime.GOOS != "windows" && fi.Mode().Perm()&0077 != 0 {
		t.Fatal(fi, err)
	}
	if h.save(&s) == nil {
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
	if err := h.save(&a); err != nil {
		t.Fatal(err)
	}
	b.FileName = filename(at, 2)
	if err := os.Symlink(filepath.Join(h.dir, a.FileName), filepath.Join(h.dir, b.FileName)); err != nil {
		if runtime.GOOS == "windows" && errors.Is(err, syscall.Errno(1314)) {
			t.Skip("creating a symlink requires Windows Developer Mode or permission")
		}
		t.Fatal(err)
	}
	bad := record(at)
	bad.FileName = filename(at, 3)
	if err := os.WriteFile(filepath.Join(h.dir, bad.FileName), []byte("{"), 0600); err != nil {
		t.Fatal(err)
	}
	edited := record(at)
	edited.Spec.Runs = 9999999
	if err := h.save(&edited); err != nil {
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
		if runtime.GOOS == "windows" && errors.Is(err, syscall.Errno(1314)) {
			t.Skip("creating a symlink requires Windows Developer Mode or permission")
		}
		t.Fatal(err)
	}
	h.dir = link
	other := record(at)
	if h.save(&other) == nil {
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
		if err := h.save(&s); err != nil {
			t.Fatal(err)
		}
		newest = append([]snapshot{s}, newest...)
	}
	first, err := h.list("")
	if err != nil || len(first.Records) != 10 || first.Next != newest[9].ID {
		t.Fatalf("first page length %d, next %q, err %v", len(first.Records), first.Next, err)
	}
	// Saving another result must not shift the page boundary mid-navigation.
	newer := record(now.Add(time.Minute))
	if err := h.save(&newer); err != nil {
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

func writeHistoryFixture(t testing.TB, dir string, s snapshot) {
	t.Helper()
	data, err := json.Marshal(s)
	if err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dir, s.FileName), data, 0600); err != nil {
		t.Fatal(err)
	}
}

func TestHistoryShortNamesAndLegacyOrder(t *testing.T) {
	h := &history{dir: t.TempDir()}
	// Fall back from 01:59 to 01:00. Local dates can repeat even when the
	// absolute time advanced. The test machine need not use this time zone.
	first := time.Date(2026, 11, 1, 1, 59, 59, 123456789, time.FixedZone("EDT", -4*3600))
	second := first.Add(time.Hour).In(time.FixedZone("EST", -5*3600))
	old := record(first.Add(time.Minute))
	old.FileName = "WiFi-Test-20261101-060059.123456789-" + old.ID + ".json"
	writeHistoryFixture(t, h.dir, old)
	earlier := record(first)
	later := record(second)
	newest := record(second.Add(time.Nanosecond))
	// Deliberately save out of order. The suffix must not determine recency.
	for _, s := range []*snapshot{&newest, &earlier, &later} {
		if err := h.save(s); err != nil {
			t.Fatal(err)
		}
	}
	if newest.FileName != "WiFi-Test-20261101-015959.json" || earlier.FileName != "WiFi-Test-20261101-015959-2.json" ||
		later.FileName != "WiFi-Test-20261101-015959-3.json" {
		t.Fatal(newest.FileName, earlier.FileName, later.FileName)
	}
	h = &history{dir: h.dir}
	p, err := h.list("")
	if err != nil || p.Skipped != 0 || len(p.Records) != 4 {
		t.Fatal(p, err)
	}
	for i, want := range []snapshot{newest, later, old, earlier} {
		got := p.Records[i]
		if got.ID != want.ID || got.FileName != want.FileName || !got.SavedAt.Equal(want.SavedAt) || got.Note != want.Note {
			t.Fatalf("record %d changed: %+v", i, got)
		}
	}
	h.action = func(action, path string) error {
		if path != filepath.Join(h.dir, old.FileName) {
			t.Fatalf("legacy action targeted %q", path)
		}
		if action == "delete" {
			return os.Remove(path)
		}
		return nil
	}
	if h.apply("reveal", old.ID) != nil || h.apply("delete", old.ID) != nil {
		t.Fatal("legacy action failed")
	}
	if p, err := h.list(""); err != nil || len(p.Records) != 3 || p.Skipped != 0 {
		t.Fatal(p, err)
	}
}

func TestHistoryConcurrentWritersAndExactTimestampTies(t *testing.T) {
	dir := t.TempDir()
	const count = 13
	at := time.Date(2026, 12, 31, 23, 59, 59, 999999999, time.Local)
	var wg sync.WaitGroup
	for range count {
		wg.Go(func() {
			// Independent instances must rely on exclusive publication, not h.mu.
			h := &history{dir: dir}
			s := record(at)
			if err := h.save(&s); err != nil {
				t.Error(err)
			}
		})
	}
	wg.Wait()
	h := &history{dir: dir}
	p, err := h.list("")
	if err != nil || p.Next == "" || len(p.Records) != pageSize {
		t.Fatal(err, p)
	}
	next, err := h.list(p.Next)
	if err != nil || next.Next != "" || len(next.Records) != count-pageSize {
		t.Fatal(err, next)
	}
	files, err := os.ReadDir(dir)
	if err != nil || len(files) != count {
		t.Fatal("unexpected temporary or missing files", files, err)
	}
	names := map[string]bool{}
	previous := ""
	for _, s := range append(p.Records, next.Records...) {
		if !s.SavedAt.Equal(at) || previous != "" && s.ID >= previous {
			t.Fatal("unstable tie break", s)
		}
		previous = s.ID
		names[s.FileName] = true
	}
	for i := 1; i <= count; i++ {
		name := "WiFi-Test-20261231-235959"
		if i != 1 {
			name += "-" + strconv.Itoa(i)
		}
		if !names[name+".json"] {
			t.Fatal("missing file", name)
		}
	}
}

func TestHistoryRevalidatesCachedNamesAndIDs(t *testing.T) {
	h := &history{dir: t.TempDir(), action: func(string, string) error { t.Fatal("wrong file targeted"); return nil }}
	at := time.Now().UTC()
	a := record(at)
	if err := h.save(&a); err != nil {
		t.Fatal(err)
	}
	if _, err := h.list(""); err != nil {
		t.Fatal(err)
	}
	// Duplicate IDs must never result in one arbitrary record winning.
	b := a
	b.FileName = filename(at, 2)
	writeHistoryFixture(t, h.dir, b)
	if p, err := h.list(""); err != nil || len(p.Records) != 0 || p.Skipped != 2 || !errors.Is(h.apply("delete", a.ID), fs.ErrInvalid) {
		t.Fatal("ambiguous ID", p, err)
	}
	if err := os.Remove(filepath.Join(h.dir, b.FileName)); err != nil {
		t.Fatal(err)
	}
	// Preserve size, mtime and inode while swapping IDs. The action must
	// re-open the actual file rather than trust cached metadata.
	info := h.cache[a.FileName].info
	b.ID, b.FileName = rand.Text(), a.FileName
	path := filepath.Join(h.dir, a.FileName)
	raw, err := json.MarshalIndent(b, "", "  ")
	if err != nil || int64(len(raw)) != info.Size() {
		t.Fatal(err)
	}
	if err := os.WriteFile(path, raw, 0600); err != nil {
		t.Fatal(err)
	}
	if err := os.Chtimes(path, info.ModTime(), info.ModTime()); err != nil {
		t.Fatal(err)
	}
	if h.apply("delete", a.ID) == nil {
		t.Fatal("stale ID accepted")
	}
	if p, err := h.list(""); err != nil || len(p.Records) != 1 || p.Records[0].ID != b.ID {
		t.Fatal("cache was not refreshed", p, err)
	}
	// Even after a successful list, a link cannot replace a managed file.
	if err := os.Remove(path); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink(filepath.Join(t.TempDir(), "outside"), path); err != nil {
		if runtime.GOOS == "windows" && errors.Is(err, syscall.Errno(1314)) {
			t.Skip("creating a symlink requires Windows Developer Mode or permission")
		}
		t.Fatal(err)
	}
	if h.apply("reveal", b.ID) == nil {
		t.Fatal("followed symlink")
	}
}

func TestHistoryFilenameValidation(t *testing.T) {
	at := time.Date(2026, 1, 1, 9, 8, 7, 6, time.UTC)
	s := record(at)
	for _, name := range []string{
		"WiFi-Test-20260101-090807-1.json", "WiFi-Test-20260101-090807-02.json",
		"WiFi-Test-20260101-090807-0.json", "WiFi-Test-20260101-090808.json",
		"WiFi-Test-20260101-090807.000000005-" + s.ID + ".json",
		"WiFi-Test-20260101-090807.000000006-" + rand.Text() + ".json",
		"../WiFi-Test-20260101-090807.json", "WiFi-Test-20260101-090807.json.bak",
	} {
		s.FileName = name
		if matchesFilename(s, name) {
			t.Fatal("accepted", name)
		}
	}
	s.FileName = filename(at, 1)
	if matchesFilename(s, filename(at, 2)) {
		t.Fatal("filename not bound to record")
	}
	s.ID = strings.Repeat(".", 26)
	if matchesFilename(s, s.FileName) {
		t.Fatal("malformed ID accepted")
	}
}

// Simulate a backlog of three-run, bidirectional transfers. A page turn
// should only decode the ten displayed sample arrays once the index is warm.
func BenchmarkHistoryPage(b *testing.B) {
	h := &history{dir: b.TempDir()}
	at := time.Now().UTC()
	for i := range 100 {
		s := record(at.Add(time.Duration(i) * time.Second))
		s.FileName = filename(s.SavedAt, 1)
		s.Run, s.Spec.Runs, s.Spec.Duration = 3, 3, 30
		for j := range 180 {
			dir := "download"
			if j%60 >= 30 {
				dir = "upload"
			}
			start := at.Add(time.Duration(j) * time.Second)
			sec := float64(j % 30)
			s.Samples = append(s.Samples, iperf.Sample{Run: j/60 + 1, Direction: dir, Start: sec, End: sec + 1, StartAt: start, EndAt: start.Add(time.Second), Mbps: 123.45})
			s.WiFiSamples = append(s.WiFiSamples, wifiSample{At: start, Run: j/60 + 1, Direction: dir, Phase: "running", WiFi: &network.WiFi{RSSI: -50, Noise: -90, Channel: 36, Width: 80, PHY: "802.11ax", TxRate: 1200}})
		}
		writeHistoryFixture(b, h.dir, s)
	}
	page, err := h.list("")
	if err != nil || page.Next == "" {
		b.Fatal(err)
	}
	for _, mode := range []string{"cold", "warm"} {
		b.Run(mode, func(b *testing.B) {
			for b.Loop() {
				if mode == "cold" {
					h.cache = nil
				}
				if p, err := h.list(page.Next); err != nil || len(p.Records) != pageSize {
					b.Fatal(err)
				}
			}
		})
	}
}

func TestAndroidHistoryPublication(t *testing.T) {
	root, err := os.OpenRoot(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	defer root.Close()
	name := "WiFi-Test-20261231-235959.json"
	if err := publishAndroidRecord(root, ".missing", name); !errors.Is(err, fs.ErrNotExist) {
		t.Fatalf("missing source: %v", err)
	}
	if _, err := root.Lstat(name); !errors.Is(err, fs.ErrNotExist) {
		t.Fatalf("reservation survived failed rename: %v", err)
	}
	for _, item := range []struct{ temp, data string }{{".first", "original"}, {".second", "other"}} {
		if err := root.WriteFile(item.temp, []byte(item.data), 0600); err != nil {
			t.Fatal(err)
		}
	}
	if err := publishAndroidRecord(root, ".first", name); err != nil {
		t.Fatal(err)
	}
	if err := publishAndroidRecord(root, ".second", name); !errors.Is(err, fs.ErrExist) {
		t.Fatalf("expected collision, got %v", err)
	}
	for file, want := range map[string]string{name: "original", ".second": "other"} {
		if data, err := root.ReadFile(file); err != nil || string(data) != want {
			t.Fatalf("unexpected %s contents %q: %v", file, data, err)
		}
	}
}
