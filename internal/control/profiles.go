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
	maxTemplates    = 12
	templatesFile   = "Templates.json"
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

// Keep quick profiles in their original file. Older releases reject more
// than three entries and must remain able to update that file independently.
type profileLibrary struct {
	file                                   string
	limit                                  int
	invalid, badID, conflict, inaccessible string
}

func libraryFor(action string) profileLibrary {
	switch action {
	case "templates", "save-template", "delete-template":
		return profileLibrary{
			file: templatesFile, limit: maxTemplates,
			invalid:      "Check the template name, address, port and test settings.",
			badID:        "Invalid template ID.",
			conflict:     "Check for a duplicate name or a changed template. Save up to 12 templates.",
			inaccessible: "Cannot access saved templates on this device.",
		}
	default:
		return profileLibrary{
			file: profilesFile, limit: maxProfiles,
			invalid:      "Check the profile name, address, port and test settings.",
			badID:        "Invalid profile ID.",
			conflict:     "Check for a duplicate name or a changed profile. Save up to three profiles.",
			inaccessible: "Cannot access saved profiles on this device.",
		}
	}
}

func (lib profileLibrary) read(dir *os.Root) ([]profile, error) {
	info, err := dir.Lstat(lib.file)
	if errors.Is(err, fs.ErrNotExist) {
		return []profile{}, nil
	}
	if err != nil || !info.Mode().IsRegular() || info.Size() > maxProfileBytes {
		return nil, fs.ErrInvalid
	}
	file, err := dir.Open(lib.file)
	if err != nil {
		return nil, err
	}
	defer file.Close()
	data, err := io.ReadAll(io.LimitReader(file, maxProfileBytes+1))
	var items []profile
	if err != nil || len(data) > maxProfileBytes || json.Unmarshal(data, &items) != nil || items == nil || len(items) > lib.limit {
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
	lib := libraryFor(action)
	readOnly := action == "profiles" || action == "templates"
	if action == "save-profile" || action == "save-template" {
		if err := os.MkdirAll(base, 0700); err != nil {
			return nil, err
		}
	}
	dir, err := os.OpenRoot(base)
	if errors.Is(err, fs.ErrNotExist) && readOnly {
		return []profile{}, nil
	}
	if err != nil {
		return nil, err
	}
	defer dir.Close()
	if !readOnly {
		unlock, err := lockProfiles(dir)
		if err != nil {
			return nil, err
		}
		defer unlock()
	}
	items, err := lib.read(dir)
	if err != nil || readOnly {
		return items, err
	}
	i := slices.IndexFunc(items, func(item profile) bool { return item.ID == p.ID })
	if p.ID != "" && i < 0 {
		return nil, errProfileConflict
	}
	switch action {
	case "delete-profile", "delete-template":
		if i < 0 {
			return nil, errProfileConflict
		}
		items = slices.Delete(items, i, i+1)
	case "save-profile", "save-template":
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
		} else if len(items) < lib.limit {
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
	if len(data) > maxProfileBytes {
		return nil, fs.ErrInvalid
	}
	tmp := ".profiles-" + rand.Text()
	if err = dir.WriteFile(tmp, data, 0600); err != nil {
		return nil, err
	}
	defer dir.Remove(tmp)
	if err = dir.Rename(tmp, lib.file); err != nil {
		return nil, err
	}
	return items, nil
}

func (c *controller) handleProfiles(w http.ResponseWriter, r *http.Request, action string) {
	lib := libraryFor(action)
	var p profile
	switch action {
	case "save-profile", "save-template":
		if !readJSON(w, r, &p) {
			return
		}
		p.Name = strings.TrimSpace(p.Name)
		if !p.valid() || (p.ID != "" && !taskID.MatchString(p.ID)) {
			fail(w, 400, lib.invalid)
			return
		}
	case "delete-profile", "delete-template":
		var req struct {
			ID string `json:"id"`
		}
		if !readJSON(w, r, &req) {
			return
		}
		if !taskID.MatchString(req.ID) {
			fail(w, 400, lib.badID)
			return
		}
		p.ID = req.ID
	}
	items, err := c.history.profiles(action, p)
	if errors.Is(err, errProfileConflict) {
		fail(w, 409, lib.conflict)
		return
	}
	if err != nil {
		fail(w, 500, lib.inaccessible)
		return
	}
	respond(w, 200, map[string]any{"profiles": items})
}
