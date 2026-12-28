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
	"strings"
	"time"
)

const (
	maxUploadBytes = 8 << 20
	downloadLimit  = 20 * time.Second
	uploadLimit    = 15 * time.Second
)

type api struct {
	slots                          chan struct{}
	block                          []byte
	downloadTimeout, uploadTimeout time.Duration
}

// New shares a transfer budget across all clients and both directions.
func New(root fs.FS) http.Handler {
	mux := http.NewServeMux()
	mux.Handle("/api/", newAPI())
	mux.Handle("/", http.FileServer(http.FS(root)))
	return mux
}

func newAPI() *api {
	a := &api{
		slots:           make(chan struct{}, 2),
		block:           make([]byte, 128<<10),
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
			"version":              "0.1.0",
			"maxUploadBytes":       maxUploadBytes,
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
			a.download(w, r)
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

func (a *api) download(w http.ResponseWriter, r *http.Request) {
	end := time.Now().Add(a.downloadTimeout)
	// The socket deadline also interrupts Write when a reader stalls.
	http.NewResponseController(w).SetWriteDeadline(end)
	w.Header().Set("Content-Type", "application/octet-stream")
	for time.Now().Before(end) && r.Context().Err() == nil {
		if _, err := w.Write(a.block); err != nil {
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
