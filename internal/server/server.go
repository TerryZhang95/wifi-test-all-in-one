// Package server serves the embedded page and its LAN measurement API.
package server

import (
	"crypto/rand"
	"encoding/json"
	"errors"
	"io"
	"io/fs"
	"mime"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"time"

	"github.com/TerryZhang95/wifi-test-all-in-one/internal/version"
)

const (
	maxUploadBytes     = 8 << 20
	maxParallelUploads = 3
	defaultBlockBytes  = 128 << 10
	downloadLimit      = 75 * time.Second
	// WriteTimeout allows HTTP overhead beyond the download deadline.
	WriteTimeout = downloadLimit + 5*time.Second
	uploadLimit  = 15 * time.Second
)

var blockSizesBytes = [...]int{16 << 10, 64 << 10, defaultBlockBytes, 256 << 10, 512 << 10, 1 << 20}

type api struct {
	build                          version.Info
	slots, downloads               chan struct{}
	block                          []byte
	downloadTimeout, uploadTimeout time.Duration
}

// New shares a transfer budget across all clients and both directions.
func New(root fs.FS) http.Handler {
	mux := http.NewServeMux()
	a := newAPI()
	a.build = version.Read(root)
	mux.Handle("/api/", a)
	mux.Handle("/", http.FileServer(http.FS(root)))
	return mux
}

func newAPI() *api {
	a := &api{
		// Allow one overlapping transfer while a cancelled request unwinds.
		slots:           make(chan struct{}, maxParallelUploads+1),
		downloads:       make(chan struct{}, 2),
		block:           make([]byte, blockSizesBytes[len(blockSizesBytes)-1]),
		downloadTimeout: downloadLimit,
		uploadTimeout:   uploadLimit,
	}
	// Reuse incompressible bytes so random generation stays off the hot path.
	rand.Read(a.block)
	return a
}

func (a *api) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	w.Header().Set("Cross-Origin-Resource-Policy", "same-origin")
	if !sameOrigin(r) {
		http.Error(w, "Cross-origin request", http.StatusForbidden)
		return
	}
	method := http.MethodGet
	if r.URL.Path == "/api/upload" {
		method = http.MethodPost
	}
	if r.Method != method {
		w.Header().Set("Allow", method)
		http.Error(w, "Method not allowed", http.StatusMethodNotAllowed)
		return
	}
	if method == http.MethodGet && r.ContentLength != 0 {
		http.Error(w, "Unexpected request body", http.StatusBadRequest)
		return
	}
	switch r.URL.Path {
	case "/api/info":
		w.Header().Set("Content-Type", "application/json")
		json.NewEncoder(w).Encode(map[string]any{
			"version":              a.build.Version,
			"revision":             a.build.Revision,
			"blockSizesBytes":      blockSizesBytes,
			"maxUploadBytes":       maxUploadBytes,
			"maxParallelUploads":   maxParallelUploads,
			"downloadLimitSeconds": downloadLimit.Seconds(),
			"uploadLimitSeconds":   uploadLimit.Seconds(),
		})
	case "/api/ping":
		w.WriteHeader(http.StatusNoContent)
	case "/api/download", "/api/upload":
		select {
		case a.slots <- struct{}{}:
			defer func() { <-a.slots }()
		default:
			http.Error(w, "Transfer slots busy", http.StatusTooManyRequests)
			return
		}
		if method == http.MethodPost {
			a.upload(w, r)
		} else {
			select {
			case a.downloads <- struct{}{}:
				defer func() { <-a.downloads }()
				a.download(w, r)
			default:
				http.Error(w, "Transfer slots busy", http.StatusTooManyRequests)
			}
		}
	default:
		http.NotFound(w, r)
	}
}

// Browsers may omit Origin on GET. Fetch Metadata also covers same-site
// requests from a different port. Non-browser LAN clients need no headers.
func sameOrigin(r *http.Request) bool {
	switch r.Header.Get("Sec-Fetch-Site") {
	case "", "same-origin", "none":
	default:
		return false
	}
	origins := r.Header.Values("Origin")
	if len(origins) != 0 {
		return len(origins) == 1 && strings.EqualFold(origins[0], "http://"+r.Host)
	}
	// Plain HTTP LAN pages may also omit Fetch Metadata.
	if ref := r.Referer(); ref != "" {
		u, err := url.Parse(ref)
		return err == nil && u.Scheme == "http" && strings.EqualFold(u.Host, r.Host)
	}
	return true
}

func downloadBlockSize(rawQuery string) (int, bool) {
	query, err := url.ParseQuery(rawQuery)
	if err != nil {
		return 0, false
	}
	values, present := query["blockBytes"]
	if !present {
		return defaultBlockBytes, true
	}
	if len(values) == 1 {
		for _, size := range blockSizesBytes {
			if values[0] == strconv.Itoa(size) {
				return size, true
			}
		}
	}
	return 0, false
}

func (a *api) download(w http.ResponseWriter, r *http.Request) {
	size, ok := downloadBlockSize(r.URL.RawQuery)
	if !ok {
		http.Error(w, "Invalid blockBytes", http.StatusBadRequest)
		return
	}
	block := a.block[:size]
	end := time.Now().Add(a.downloadTimeout)
	// The socket deadline also interrupts Write when a reader stalls.
	http.NewResponseController(w).SetWriteDeadline(end)
	w.Header().Set("Content-Type", "application/octet-stream")
	for time.Now().Before(end) && r.Context().Err() == nil {
		if _, err := w.Write(block); err != nil {
			return
		}
	}
}

func (a *api) upload(w http.ResponseWriter, r *http.Request) {
	media, _, err := mime.ParseMediaType(r.Header.Get("Content-Type"))
	if err != nil || media != "application/octet-stream" || len(r.Header.Values("Content-Type")) != 1 || r.Header.Get("Content-Encoding") != "" {
		http.Error(w, "Expected unencoded binary data", http.StatusUnsupportedMediaType)
		return
	}
	if r.ContentLength > maxUploadBytes {
		http.Error(w, "Upload too large", http.StatusRequestEntityTooLarge)
		return
	}
	http.NewResponseController(w).SetReadDeadline(time.Now().Add(a.uploadTimeout))
	body := http.MaxBytesReader(w, r.Body, maxUploadBytes)
	n, err := io.Copy(io.Discard, body)
	var tooLarge *http.MaxBytesError
	switch {
	case errors.As(err, &tooLarge):
		http.Error(w, "Upload too large", http.StatusRequestEntityTooLarge)
	case err != nil || n == 0 || (r.ContentLength >= 0 && n != r.ContentLength) || r.Context().Err() != nil:
		http.Error(w, "Empty or incomplete upload", http.StatusBadRequest)
	default:
		w.Header().Set("Content-Type", "application/json")
		json.NewEncoder(w).Encode(map[string]int64{"receivedBytes": n})
	}
}
