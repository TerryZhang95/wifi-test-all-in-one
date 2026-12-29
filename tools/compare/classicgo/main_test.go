package main

import (
	"bytes"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"syscall"
	"testing"
)

func TestAssets(t *testing.T) {
	dir := t.TempDir()
	h := handler(dir, io.Discard)
	for _, file := range []string{"speedtest_worker.js", "speedtest.js", "index-classic.html", "other"} {
		if err := os.WriteFile(filepath.Join(dir, file), []byte(file), 0600); err != nil {
			t.Fatal(err)
		}
		w := httptest.NewRecorder()
		h.ServeHTTP(w, httptest.NewRequest("GET", "/"+file, nil))
		if file == "other" {
			if w.Code != 404 {
				t.Fatal(w.Code)
			}
		} else if w.Code != 200 || w.Body.String() != file {
			t.Fatal(w.Code, w.Body)
		}
	}
	for path, want := range map[string]int{"/": 302, "/backend/getIP.php?isp=true": 200, "/backend/empty.php": 200, "/api/info": 404} {
		w := httptest.NewRecorder()
		h.ServeHTTP(w, httptest.NewRequest("GET", path, nil))
		if w.Code != want || (path == "/" && w.Header().Get("Location") != "/index-classic.html") || (path == "/backend/empty.php" && w.Body.Len() != 0) {
			t.Fatal(path, w.Code, w.Body)
		}
	}
}

type interrupted struct{}

func (interrupted) Read([]byte) (int, error) { return 0, io.ErrUnexpectedEOF }

func TestBodyAccounting(t *testing.T) {
	limit := int64(8 << 20)
	if os.Getenv("CLASSICGO_OVERLAY") == "1" {
		limit = 20 << 20
	}
	data := make([]byte, limit+1)
	var events bytes.Buffer
	h := handler(t.TempDir(), &events)
	for _, tc := range []struct {
		name, encoding string
		body           io.Reader
		size           int64
		status         int
		outcome        string
		read           int64
	}{
		{"limit", "identity", bytes.NewReader(data[:limit]), limit, 200, "complete", limit},
		{"small", "", strings.NewReader("abc"), 3, 200, "complete", 3},
		{"compressed", "gzip", strings.NewReader("abc"), 3, 415, "error", 0},
		{"over", "", bytes.NewReader(data), limit + 1, 413, "error", 0},
		{"chunked over", "", bytes.NewReader(data), -1, 413, "error", limit + 1},
		{"aborted", "", io.MultiReader(strings.NewReader("abc"), interrupted{}), limit, 400, "cancelled", 3},
	} {
		t.Run(tc.name, func(t *testing.T) {
			w := httptest.NewRecorder()
			req := httptest.NewRequest("POST", "/backend/empty.php?r=1", tc.body)
			req.ContentLength = tc.size
			if tc.encoding != "" {
				req.Header.Set("Content-Encoding", tc.encoding)
			}
			h.ServeHTTP(w, req)
			var e event
			if err := json.NewDecoder(&events).Decode(&e); err != nil {
				t.Fatal(err)
			}
			if w.Code != tc.status || e.Status != tc.status || e.Event != "upload" || e.Outcome != tc.outcome || e.Bytes != tc.read || e.Length != tc.size || (w.Code == 200 && w.Body.Len() != 0) {
				t.Fatal(w.Code, w.Body, e)
			}
		})
	}
}

type truncated struct{ http.ResponseWriter }

func (truncated) Write([]byte) (int, error) { return 13, syscall.EPIPE }

func TestDownload(t *testing.T) {
	var events bytes.Buffer
	h := handler(t.TempDir(), &events)
	w := httptest.NewRecorder()
	h.ServeHTTP(w, httptest.NewRequest("GET", "/backend/garbage.php?ckSize=2", nil))
	var e event
	if err := json.NewDecoder(&events).Decode(&e); err != nil {
		t.Fatal(err)
	}
	if !w.Flushed || w.Body.Len() != 2<<20 || !bytes.Equal(w.Body.Bytes()[:1<<20], w.Body.Bytes()[1<<20:]) || e.Outcome != "complete" || e.Bytes != 2<<20 {
		t.Fatal(w.Body.Len(), e)
	}
	h.ServeHTTP(truncated{httptest.NewRecorder()}, httptest.NewRequest("GET", "/backend/garbage.php?ckSize=100", nil))
	if err := json.NewDecoder(&events).Decode(&e); err != nil {
		t.Fatal(err)
	}
	if e.Event != "download" || e.Outcome != "cancelled" || e.Bytes != 13 || e.Length != 100<<20 {
		t.Fatal(e)
	}
}
