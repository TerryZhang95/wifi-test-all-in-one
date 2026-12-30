package control

import (
	"crypto/rand"
	"encoding/json"
	"errors"
	"io"
	"io/fs"
	"net/http"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"unicode"
	"unicode/utf8"

	"github.com/TerryZhang95/wifi-test-all-in-one/internal/iperf"
)

const (
	maxProfiles     = 3
	profilesFile    = "Profiles.json"
	maxProfileBytes = 16 << 10
)

// Configurations are independent of test history, browser ports and session
// tokens. Never store notes, results, listener state or a "last used" pointer.
type profile struct {
	ID   string     `json:"id,omitempty"`
	Name string     `json:"name"`
	Spec iperf.Spec `json:"spec"`
}

func (p profile) valid() bool {
	return p.Name != "" && strings.TrimSpace(p.Name) == p.Name && utf8.RuneCountInString(p.Name) <= 40 &&
		strings.IndexFunc(p.Name, unicode.IsControl) < 0 && p.Spec.ValidProfile()
}

var profileMu sync.Mutex
var errProfileConflict = errors.New("profile changed or limit reached")

func readProfiles(dir *os.Root) ([]profile, error) {
	info, err := dir.Lstat(profilesFile)
	if errors.Is(err, fs.ErrNotExist) {
		return []profile{}, nil
	}
	if err != nil || !info.Mode().IsRegular() || info.Size() > maxProfileBytes {
		return nil, fs.ErrInvalid
	}
	file, err := dir.Open(profilesFile)
	if err != nil {
		return nil, err
	}
	defer file.Close()
	data, err := io.ReadAll(io.LimitReader(file, maxProfileBytes+1))
	var items []profile
	if err != nil || len(data) > maxProfileBytes || json.Unmarshal(data, &items) != nil || items == nil || len(items) > maxProfiles {
		return nil, fs.ErrInvalid
	}
	for i, p := range items {
		if !taskID.MatchString(p.ID) || !p.valid() {
			return nil, fs.ErrInvalid
		}
		for _, prev := range items[:i] {
			if prev.ID == p.ID || strings.EqualFold(prev.Name, p.Name) {
				return nil, fs.ErrInvalid
			}
		}
	}
	return items, nil
}

// Serialize changes from tabs, and publish the entire small list atomically.
// Give replacements a fresh ID so a stale tab cannot delete a newer version.
func (h *history) profiles(action string, p profile) ([]profile, error) {
	profileMu.Lock()
	defer profileMu.Unlock()
	if h.dir == "" || !filepath.IsAbs(h.dir) {
		return nil, fs.ErrInvalid
	}
	base := filepath.Dir(h.dir)
	if action == "save-profile" {
		if err := os.MkdirAll(base, 0700); err != nil {
			return nil, err
		}
	}
	dir, err := os.OpenRoot(base)
	if errors.Is(err, fs.ErrNotExist) && action == "profiles" {
		return []profile{}, nil
	}
	if err != nil {
		return nil, err
	}
	defer dir.Close()
	if action != "profiles" {
		unlock, err := lockProfiles(dir)
		if err != nil {
			return nil, err
		}
		defer unlock()
	}
	items, err := readProfiles(dir)
	if err != nil || action == "profiles" {
		return items, err
	}
	i := slices.IndexFunc(items, func(item profile) bool { return item.ID == p.ID })
	if p.ID != "" && i < 0 {
		return nil, errProfileConflict
	}
	switch action {
	case "delete-profile":
		if i < 0 {
			return nil, errProfileConflict
		}
		items = slices.Delete(items, i, i+1)
	case "save-profile":
		if !p.valid() {
			return nil, fs.ErrInvalid
		}
		for j, other := range items {
			if i != j && strings.EqualFold(p.Name, other.Name) {
				return nil, errProfileConflict
			}
		}
		p.ID = rand.Text()
		if i >= 0 {
			items[i] = p
		} else if len(items) < maxProfiles {
			items = append(items, p)
		} else {
			return nil, errProfileConflict
		}
	default:
		return nil, fs.ErrInvalid
	}
	data, err := json.MarshalIndent(items, "", "  ")
	if err != nil {
		return nil, err
	}
	tmp := ".profiles-" + rand.Text()
	if err = dir.WriteFile(tmp, data, 0600); err != nil {
		return nil, err
	}
	defer dir.Remove(tmp)
	if err = dir.Rename(tmp, profilesFile); err != nil {
		return nil, err
	}
	return items, nil
}

func (c *controller) handleProfiles(w http.ResponseWriter, r *http.Request, action string) {
	var p profile
	switch action {
	case "save-profile":
		if !readJSON(w, r, &p) {
			return
		}
		p.Name = strings.TrimSpace(p.Name)
		if !p.valid() || (p.ID != "" && !taskID.MatchString(p.ID)) {
			fail(w, 400, "Check the profile name, address, port and test settings.")
			return
		}
	case "delete-profile":
		var req struct {
			ID string `json:"id"`
		}
		if !readJSON(w, r, &req) {
			return
		}
		if !taskID.MatchString(req.ID) {
			fail(w, 400, "Invalid profile ID.")
			return
		}
		p.ID = req.ID
	}
	items, err := c.history.profiles(action, p)
	if errors.Is(err, errProfileConflict) {
		fail(w, 409, "Check for a duplicate name or a changed profile. Save up to three profiles.")
		return
	}
	if err != nil {
		fail(w, 500, "Cannot access saved profiles on this device.")
		return
	}
	respond(w, 200, map[string]any{"profiles": items})
}
