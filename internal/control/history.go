package control

import (
	"crypto/rand"
	"encoding/json"
	"errors"
	"io"
	"io/fs"
	"os"
	"path/filepath"
	"regexp"
	"runtime"
	"slices"
	"strconv"
	"strings"
	"sync"
	"time"
)

// The host owns one file per client task. A browser never supplies a path.
type history struct {
	dir    string
	mu     sync.Mutex
	action func(string, string) error
	cache  map[string]recordRef
}

// Local names can't be sorted across time zones or daylight-saving changes.
// Cache only the fields needed for ID lookup, sorting and filtering, never
// sample arrays. Resolve duplicate IDs across the whole directory first.
type recordRef struct {
	info     fs.FileInfo
	id       string
	saved    time.Time
	address  string
	protocol string
	phase    string
	note     string
}

func historyReference(info fs.FileInfo, s *snapshot) recordRef {
	return recordRef{info: info, id: s.ID, saved: s.SavedAt,
		address: s.Spec.Address, protocol: s.Spec.Protocol, phase: s.Phase, note: s.Note}
}

func newHistory() *history {
	h := &history{action: fileAction}
	if runtime.GOOS == "linux" {
		base := os.Getenv("XDG_DATA_HOME")
		if !filepath.IsAbs(base) {
			home, err := os.UserHomeDir()
			if err != nil || !filepath.IsAbs(home) {
				return h
			}
			base = filepath.Join(home, ".local", "share")
		}
		h.dir = filepath.Join(base, "wifi-test", "Results")
	} else if runtime.GOOS == "windows" {
		if dir, err := os.UserConfigDir(); err == nil && filepath.IsAbs(dir) {
			h.dir = filepath.Join(dir, "WiFi Test", "Results")
		}
	} else if home, err := os.UserHomeDir(); err == nil && filepath.IsAbs(home) {
		h.dir = filepath.Join(home, "Library", "Application Support", "WiFi Test", "Results")
	}
	return h
}

type page struct {
	Records []snapshot `json:"records"`
	Next    string     `json:"next,omitempty"`
	Skipped int        `json:"skipped,omitempty"`
}

const (
	pageSize  = 10
	maxRecord = 512 << 10
	fileTime  = "20060102-150405"
)

var taskID = regexp.MustCompile(`^[A-Z2-7]{26,64}$`)
var filePattern = regexp.MustCompile(`^WiFi-Test-([0-9]{8}-[0-9]{6})(?:\.[0-9]{9}-([A-Z2-7]{26,64})|-(?:[2-9]|[1-9][0-9]+))?\.json$`)

func filename(saved time.Time, number int) string {
	stem := "WiFi-Test-" + saved.Format(fileTime)
	if number > 1 {
		stem += "-" + strconv.Itoa(number)
	}
	return stem + ".json"
}

func matchesFilename(s snapshot, name string) bool {
	m := filePattern.FindStringSubmatch(name)
	if m == nil || s.FileName != name || s.SavedAt.IsZero() || !taskID.MatchString(s.ID) {
		return false
	}
	if m[2] != "" {
		return name == "WiFi-Test-"+s.SavedAt.UTC().Format(fileTime+".000000000")+"-"+s.ID+".json"
	}
	// Use the offset saved in the JSON, not today's local time zone.
	return m[1] == s.SavedAt.Format(fileTime)
}

func (h *history) root(create bool) (*os.Root, error) {
	if h.dir == "" {
		return nil, fs.ErrInvalid
	}
	if create {
		if err := os.MkdirAll(h.dir, 0700); err != nil {
			return nil, err
		}
	}
	fi, err := os.Lstat(h.dir)
	if err != nil {
		return nil, err
	}
	if !fi.IsDir() {
		return nil, fs.ErrInvalid
	}
	return os.OpenRoot(h.dir)
}

func (h *history) save(s *snapshot) error {
	h.mu.Lock()
	defer h.mu.Unlock()
	if !taskID.MatchString(s.ID) || s.Spec.Role != "client" || s.SavedAt.IsZero() || s.FileName != "" {
		return fs.ErrInvalid
	}
	root, err := h.root(true)
	if err != nil {
		return err
	}
	defer root.Close()
	stored := *s
	for number := 1; ; number++ {
		stored.FileName = filename(stored.SavedAt, number)
		// Skip occupied names cheaply, including broken files and symlinks.
		if _, err := root.Lstat(stored.FileName); err == nil {
			continue
		} else if !errors.Is(err, fs.ErrNotExist) {
			return err
		}
		// A second app can win the race after Lstat. Never replace its file.
		if err := publishRecord(root, stored); errors.Is(err, fs.ErrExist) {
			continue
		} else if err != nil {
			return err
		}
		s.FileName = stored.FileName
		return nil
	}
}

func publishRecord(root *os.Root, s snapshot) error {
	data, err := json.MarshalIndent(s, "", "  ")
	if err != nil {
		return err
	}
	if len(data) > maxRecord {
		return fs.ErrInvalid
	}
	// Finish writing and syncing the data before publishing the result.
	tmp := ".save-" + rand.Text()
	f, err := root.OpenFile(tmp, os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0600)
	if err != nil {
		return err
	}
	defer root.Remove(tmp)
	if _, err = f.Write(data); err == nil {
		err = f.Sync()
	}
	closeErr := f.Close()
	if err != nil {
		return err
	}
	if closeErr != nil {
		return closeErr
	}
	if runtime.GOOS == "android" {
		return publishAndroidRecord(root, tmp, s.FileName)
	}
	return root.Link(tmp, s.FileName)
}

// Android denies hard links in app storage. Reserve the name exclusively,
// then replace only our own empty file in the private Results directory.
// History reads and deletion share the writer's lock.
func publishAndroidRecord(root *os.Root, tmp, name string) error {
	reservation, err := root.OpenFile(name, os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0600)
	if err != nil {
		return err
	}
	if err = reservation.Close(); err == nil {
		err = root.Rename(tmp, name)
	}
	if err != nil {
		_ = root.Remove(name)
	}
	return err
}

func readRecord(root *os.Root, name string) (snapshot, error) {
	var s snapshot
	fi, err := root.Lstat(name)
	if err != nil || !fi.Mode().IsRegular() || fi.Size() > maxRecord {
		return s, fs.ErrInvalid
	}
	f, err := root.Open(name)
	if err != nil {
		return s, err
	}
	defer f.Close()
	actual, err := f.Stat()
	if err != nil || !os.SameFile(actual, fi) {
		return s, fs.ErrInvalid
	}
	b, err := io.ReadAll(io.LimitReader(f, maxRecord+1))
	if err != nil || len(b) > maxRecord || json.Unmarshal(b, &s) != nil || s.Schema != 1 || !s.ValidRecord() ||
		!matchesFilename(s, name) {
		return s, fs.ErrInvalid
	}
	// Older reports stored samples without a summary. Enrich on read only.
	if s.WiFiReport == nil && len(s.WiFiSamples) > 0 {
		s.WiFiReport = summarizeWiFi(s.WiFiSamples)
	}
	return s, nil
}

// Refresh the index under h.mu. External edits, replacements and deletions
// must be visible even if they happened between two page requests.
func (h *history) index(root *os.Root) (map[string]recordRef, int, error) {
	entries, err := fs.ReadDir(root.FS(), ".")
	if err != nil {
		return nil, 0, err
	}
	cache := make(map[string]recordRef, len(entries))
	ids := make(map[string]recordRef, len(entries))
	skipped := 0
	for _, entry := range entries {
		name := entry.Name()
		if !filePattern.MatchString(name) {
			continue
		}
		fi, err := entry.Info()
		if err != nil || !fi.Mode().IsRegular() || fi.Size() > maxRecord {
			skipped++
			continue
		}
		ref, ok := h.cache[name]
		if !ok || !os.SameFile(ref.info, fi) || ref.info.Size() != fi.Size() || !ref.info.ModTime().Equal(fi.ModTime()) {
			s, err := readRecord(root, name)
			if err != nil {
				skipped++
				continue
			}
			ref = historyReference(fi, &s)
		}
		// External edits can bypass the 240-character note limit.
		if len(ref.note) <= 240*4 {
			cache[name] = ref
		}
		// A duplicated ID is ambiguous for both pagination and deletion.
		if old, exists := ids[ref.id]; exists {
			if old.id != "" {
				skipped++
			}
			skipped++
			ids[ref.id] = recordRef{}
			continue
		}
		ids[ref.id] = ref
	}
	h.cache = cache
	return ids, skipped, nil
}

// The index is only a hint. Reopen the selected file and verify its contents
// before sending a record to the browser or handing a path to the desktop.
func (h *history) load(root *os.Root, ref recordRef) (snapshot, error) {
	name := ref.info.Name()
	s, err := readRecord(root, name)
	if err != nil || s.ID != ref.id || !s.SavedAt.Equal(ref.saved) {
		delete(h.cache, name)
		return snapshot{}, fs.ErrInvalid
	}
	return s, nil
}

func (h *history) list(before string) (page, error) {
	return h.listMatching(historyQuery{before: before})
}

func (h *history) listMatching(filter historyQuery) (page, error) {
	h.mu.Lock()
	defer h.mu.Unlock()
	before := filter.before
	out := page{Records: []snapshot{}}
	root, err := h.root(false)
	if errors.Is(err, fs.ErrNotExist) && before == "" {
		return out, nil
	}
	if err != nil {
		return out, err
	}
	defer root.Close()
	ids, skipped, err := h.index(root)
	if err != nil {
		return out, err
	}
	if before == "" {
		out.Skipped = skipped
	} else if cursor := ids[before]; cursor.id == "" || !filter.matches(cursor) {
		return out, fs.ErrNotExist
	}
	refs := make([]recordRef, 0, len(ids))
	for _, ref := range ids {
		if ref.id != "" && filter.matches(ref) {
			refs = append(refs, ref)
		}
	}
	slices.SortFunc(refs, func(a, b recordRef) int {
		if order := b.saved.Compare(a.saved); order != 0 {
			return order
		}
		return strings.Compare(b.id, a.id)
	})
	for _, ref := range refs {
		if before != "" {
			if ref.id == before {
				before = ""
			}
			continue
		}
		if len(out.Records) == pageSize {
			out.Next = out.Records[pageSize-1].ID
			break
		}
		s, err := h.load(root, ref)
		if err != nil || !filter.matches(historyReference(ref.info, &s)) {
			// Never return a record that no longer matches the cached index.
			delete(h.cache, ref.info.Name())
			out.Skipped++
			continue
		}
		out.Records = append(out.Records, s)
	}
	return out, nil
}

func (h *history) apply(action, id string) error {
	if !taskID.MatchString(id) || (action != "delete" && action != "reveal") {
		return fs.ErrInvalid
	}
	h.mu.Lock()
	defer h.mu.Unlock()
	root, err := h.root(false)
	if err != nil {
		return err
	}
	defer root.Close()
	ids, _, err := h.index(root)
	if err != nil {
		return err
	}
	ref, ok := ids[id]
	if !ok {
		return fs.ErrNotExist
	}
	if ref.id == "" {
		return fs.ErrInvalid
	}
	s, err := h.load(root, ref)
	if err != nil {
		return err
	}
	return h.action(action, filepath.Join(h.dir, s.FileName))
}
