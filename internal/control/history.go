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
	"slices"
	"strings"
	"sync"
	"time"
)

// The host owns one file per client task. A browser never supplies a path.
// UTC filenames sort across time zones and daylight-saving transitions.
type history struct {
	dir    string
	mu     sync.Mutex
	action func(string, string) error
}

func newHistory() *history {
	h := &history{action: fileAction}
	if home, err := os.UserHomeDir(); err == nil && filepath.IsAbs(home) {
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
	fileTime  = "20060102-150405.000000000"
)

var taskID = regexp.MustCompile(`^[A-Z2-7]{26,64}$`)
var filePattern = regexp.MustCompile(`^WiFi-Test-[0-9]{8}-[0-9]{6}\.[0-9]{9}-([A-Z2-7]{26,64})\.json$`)

func filename(id string, saved time.Time) string {
	return "WiFi-Test-" + saved.UTC().Format(fileTime) + "-" + id + ".json"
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

func (h *history) save(s snapshot) error {
	if !taskID.MatchString(s.ID) || s.Spec.Role != "client" || s.FileName != filename(s.ID, s.SavedAt) {
		return fs.ErrInvalid
	}
	data, err := json.MarshalIndent(s, "", "  ")
	if err != nil {
		return err
	}
	if len(data) > maxRecord {
		return fs.ErrInvalid
	}
	h.mu.Lock()
	defer h.mu.Unlock()
	root, err := h.root(true)
	if err != nil {
		return err
	}
	defer root.Close()
	// Publish the complete file in one operation without overwriting an existing name.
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
	return root.Link(tmp, s.FileName)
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
		s.FileName != name || filename(s.ID, s.SavedAt) != name || !taskID.MatchString(s.ID) {
		return s, fs.ErrInvalid
	}
	// Older reports stored samples without a summary. Enrich on read only.
	if s.WiFiReport == nil && len(s.WiFiSamples) > 0 {
		s.WiFiReport = summarizeWiFi(s.WiFiSamples)
	}
	return s, nil
}

func (h *history) list(before string) (page, error) {
	h.mu.Lock()
	defer h.mu.Unlock()
	out := page{Records: []snapshot{}}
	root, err := h.root(false)
	if errors.Is(err, fs.ErrNotExist) {
		return out, nil
	}
	if err != nil {
		return out, err
	}
	defer root.Close()
	entries, err := fs.ReadDir(root.FS(), ".")
	if err != nil {
		return out, err
	}
	slices.Reverse(entries)
	for _, entry := range entries {
		name := entry.Name()
		match := filePattern.FindStringSubmatch(name)
		if match == nil {
			continue
		}
		if before != "" {
			if match[1] == before {
				before = ""
			}
			continue
		}
		s, err := readRecord(root, name)
		if err != nil {
			out.Skipped++
			continue
		}
		if len(out.Records) == pageSize {
			out.Next = out.Records[pageSize-1].ID
			break
		}
		out.Records = append(out.Records, s)
	}
	if before != "" {
		return out, fs.ErrNotExist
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
	entries, err := fs.ReadDir(root.FS(), ".")
	if err != nil {
		return err
	}
	var name string
	for _, e := range entries {
		if strings.HasSuffix(e.Name(), "-"+id+".json") && filePattern.MatchString(e.Name()) {
			if name != "" {
				return fs.ErrInvalid
			}
			name = e.Name()
		}
	}
	if name == "" {
		return fs.ErrNotExist
	}
	if _, err = readRecord(root, name); err != nil {
		return err
	}
	return h.action(action, filepath.Join(h.dir, name))
}
