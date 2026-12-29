package server

import (
	"bytes"
	"encoding/json"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"reflect"
	"strings"
	"testing"
	"testing/fstest"
	"time"

	"github.com/TerryZhang95/wifi-test-all-in-one/internal/version"
)

func check(t *testing.T, h http.Handler, r *http.Request, want int) *httptest.ResponseRecorder {
	t.Helper()
	w := httptest.NewRecorder()
	h.ServeHTTP(w, r)
	if w.Code != want || w.Header().Get("Cache-Control") != "no-store" || w.Header().Get("Access-Control-Allow-Origin") != "" || w.Header().Get("Content-Encoding") != "" {
		t.Fatalf("%s %s: want %d, got %d, headers %v", r.Method, r.URL, want, w.Code, w.Header())
	}
	if want >= 400 && !strings.HasPrefix(w.Header().Get("Content-Type"), "text/plain") {
		t.Fatal("expected plain text error")
	}
	return w
}

func TestRoutes(t *testing.T) {
	h := New(fstest.MapFS{"index.html": {Data: []byte("page")}})
	page := httptest.NewRecorder()
	h.ServeHTTP(page, httptest.NewRequest("GET", "/", nil))
	if page.Code != 200 || page.Body.String() != "page" {
		t.Fatal("missing page")
	}
	info := check(t, h, httptest.NewRequest("GET", "/api/info", nil), 200)
	var got map[string]any
	want := map[string]any{
		"version": version.Version, "maxUploadBytes": 8388608.0,
		"maxParallelUploads":   float64(maxParallelUploads),
		"downloadLimitSeconds": 75.0, "uploadLimitSeconds": 15.0,
		"blockSizesBytes": []any{16384.0, 65536.0, 131072.0, 262144.0, 524288.0, 1048576.0},
	}
	if info.Header().Get("Content-Type") != "application/json" || json.Unmarshal(info.Body.Bytes(), &got) != nil || !reflect.DeepEqual(got, want) {
		t.Fatal(info.Body)
	}
	if check(t, h, httptest.NewRequest("GET", "/api/ping", nil), 204).Body.Len() != 0 {
		t.Error("ping body")
	}
	for _, path := range []string{"/api/info", "/api/ping", "/api/download", "/api/upload"} {
		check(t, h, httptest.NewRequest("HEAD", path, nil), 405)
		for k, v := range map[string]string{"Origin": "http://example.com:9999", "Sec-Fetch-Site": "cross-site", "Referer": "http://other.example/"} {
			r := httptest.NewRequest("GET", path, nil)
			r.Header.Set(k, v)
			check(t, h, r, 403)
		}
	}
	check(t, h, httptest.NewRequest("GET", "/api/download", strings.NewReader("unexpected")), 400)
	check(t, h, httptest.NewRequest("GET", "/api/missing", nil), 404)
}

func TestUpload(t *testing.T) {
	h := newAPI()
	const binary = "application/octet-stream"
	for _, tc := range []struct {
		name        string
		size        int
		length      int64
		contentType string
		status      int
	}{
		{"binary", 3, 3, binary, 200},
		{"smallest fixed block", 16384, 16384, binary, 200},
		{"largest fixed block", 1048576, 1048576, binary, 200},
		{"at limit", maxUploadBytes, maxUploadBytes, binary, 200},
		{"unknown size", 7, -1, binary, 200},
		{"empty", 0, 0, binary, 400},
		{"incomplete", 3, 8, binary, 400},
		{"too large", 0, maxUploadBytes + 1, binary, 413},
		{"unbounded", maxUploadBytes + 1, -1, binary, 413},
		{"text", 3, 3, "text/plain", 415},
		{"missing type", 3, 3, "", 415},
	} {
		t.Run(tc.name, func(t *testing.T) {
			r := httptest.NewRequest("POST", "/api/upload", bytes.NewReader(make([]byte, tc.size)))
			r.ContentLength = tc.length
			r.Header.Set("Content-Type", tc.contentType)
			r.Header.Set("Origin", "http://"+r.Host)
			w := check(t, h, r, tc.status)
			if tc.status == 200 && (w.Header().Get("Content-Type") != "application/json" || strings.TrimSpace(w.Body.String()) != fmt.Sprintf(`{"receivedBytes":%d}`, tc.size)) {
				t.Fatal(w.Body)
			}
		})
	}
}

func waitSlots(t *testing.T, a *api, n int) {
	t.Helper()
	deadline := time.Now().Add(3 * time.Second)
	for len(a.slots) != n {
		if time.Now().After(deadline) {
			t.Fatalf("got %d occupied slots, want %d", len(a.slots), n)
		}
		time.Sleep(time.Millisecond)
	}
}

// Leave the peers stalled so a blocked socket write or read needs a deadline.
func TestTransferSlots(t *testing.T) {
	for _, mode := range []string{"disconnect", "timeout"} {
		t.Run(mode, func(t *testing.T) {
			a := newAPI()
			if mode == "timeout" {
				a.downloadTimeout = 500 * time.Millisecond
				a.uploadTimeout = 500 * time.Millisecond
			}
			s := httptest.NewServer(a)
			defer s.Close()
			res, err := s.Client().Get(s.URL + "/api/download")
			if err != nil {
				t.Fatal(err)
			}
			defer res.Body.Close()
			if res.StatusCode != 200 || res.Header.Get("Content-Type") != "application/octet-stream" || res.Header.Get("Content-Encoding") != "" || res.Header.Get("Cache-Control") != "no-store" {
				t.Fatal(res)
			}
			if _, err := io.ReadFull(res.Body, make([]byte, len(a.block)+1)); err != nil {
				t.Fatal(err)
			}
			// One lingering download must leave room for the advertised upload fan-out.
			var uploads []net.Conn
			for range maxParallelUploads {
				conn, err := net.Dial("tcp", s.Listener.Addr().String())
				if err != nil {
					t.Fatal(err)
				}
				defer conn.Close()
				uploads = append(uploads, conn)
				if _, err := io.WriteString(conn, "POST /api/upload HTTP/1.1\r\nHost: localhost\r\nContent-Type: application/octet-stream\r\nContent-Length: 10\r\n\r\nabc"); err != nil {
					t.Fatal(err)
				}
			}
			waitSlots(t, a, maxParallelUploads+1)
			check(t, a, httptest.NewRequest("GET", "/api/download?blockBytes=0", nil), 429)
			check(t, a, httptest.NewRequest("POST", "/api/upload", nil), 429)
			check(t, a, httptest.NewRequest("GET", "/api/ping", nil), 204)
			if mode == "disconnect" {
				res.Body.Close()
				for _, conn := range uploads {
					conn.Close()
				}
			}
			waitSlots(t, a, 0)
			if len(a.downloads) != 0 {
				t.Fatal("download slot leaked")
			}
			if mode == "timeout" {
				for _, conn := range uploads {
					conn.SetReadDeadline(time.Now().Add(time.Second))
					data, _ := io.ReadAll(conn)
					if bytes.Contains(data, []byte("200 OK")) {
						t.Fatal("partial upload acknowledged")
					}
				}
			}
		})
	}
}

// Inspect calls to Write directly because TCP and browsers can split or combine them.
type blockRecorder struct {
	*httptest.ResponseRecorder
	blocks [][]byte
}

func (w *blockRecorder) Write(p []byte) (int, error) {
	w.blocks = append(w.blocks, p)
	if len(w.blocks) == 2 {
		return 0, io.ErrClosedPipe
	}
	return len(p), nil
}

func TestDownloadBlocks(t *testing.T) {
	a := newAPI()
	for _, size := range []int{0, 16384, 65536, 131072, 262144, 524288, 1048576} {
		path := "/api/download"
		want := size
		if size == 0 {
			want = 131072
		} else {
			path += fmt.Sprintf("?blockBytes=%d", size)
		}
		w := &blockRecorder{ResponseRecorder: httptest.NewRecorder()}
		a.ServeHTTP(w, httptest.NewRequest("GET", path, nil))
		if len(w.blocks) != 2 || len(a.slots) != 0 {
			t.Fatalf("%s: got %d writes, %d occupied slots", path, len(w.blocks), len(a.slots))
		}
		for _, block := range w.blocks {
			if len(block) != want || &block[0] != &a.block[0] {
				t.Fatalf("%s: expected %d bytes from shared buffer, got %d bytes", path, want, len(block))
			}
		}
	}
}

func TestInvalidDownloadBlocks(t *testing.T) {
	a := newAPI()
	// Bound the test even if a regression starts streaming an invalid request.
	a.downloadTimeout = time.Millisecond
	for _, value := range []string{"", "0", "-16384", "16383", "1048577", "81920", "16KiB", "16384.0", "016384", "%ff", "%zz", "16384&blockBytes=65536", "16384&blockBytes=16384"} {
		check(t, a, httptest.NewRequest("GET", "/api/download?blockBytes="+value, nil), 400)
	}
	if len(a.slots) != 0 {
		t.Fatal("invalid download retained a transfer slot")
	}
}

func TestDownloadLimit(t *testing.T) {
	a := newAPI()
	s := httptest.NewServer(a)
	defer s.Close()
	var downloads []*http.Response
	for range 2 {
		res, err := s.Client().Get(s.URL + "/api/download")
		if err != nil {
			t.Fatal(err)
		}
		defer res.Body.Close()
		if res.StatusCode != 200 {
			t.Fatal(res.Status)
		}
		downloads = append(downloads, res)
	}
	// An invalid block bounds the test if the download cap regresses.
	check(t, a, httptest.NewRequest("GET", "/api/download?blockBytes=0", nil), 429)
	r := httptest.NewRequest("POST", "/api/upload", strings.NewReader("abc"))
	r.Header.Set("Content-Type", "application/octet-stream")
	check(t, a, r, 200)
	for _, res := range downloads {
		res.Body.Close()
	}
	waitSlots(t, a, 0)
	check(t, a, httptest.NewRequest("GET", "/api/download?blockBytes=0", nil), 400)
	if len(a.downloads) != 0 {
		t.Fatal("download slot leaked")
	}
}
