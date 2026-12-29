// Command classicgo adapts the local Go upload handler for an isolated classic client trial.
package main

import (
	"crypto/rand"
	"encoding/json"
	"errors"
	"flag"
	"io"
	"log"
	"net/http"
	"os"
	"strconv"
	"strings"
	"syscall"
	"time"

	"github.com/TerryZhang95/wifi-test-all-in-one/internal/server"
)

func main() {
	addr := flag.String("addr", ":8080", "container listen address")
	dir := flag.String("dir", "/client", "directory containing the three classic assets")
	flag.Parse()
	srv := &http.Server{Addr: *addr, Handler: handler(*dir, os.Stderr), ReadHeaderTimeout: 5 * time.Second, ReadTimeout: 20 * time.Second, WriteTimeout: server.WriteTimeout, IdleTimeout: 30 * time.Second}
	log.Fatal(srv.ListenAndServe())
}

func handler(dir string, events io.Writer) http.Handler {
	root := os.DirFS(dir)
	api := server.New(root)
	mux := http.NewServeMux()
	mux.HandleFunc("GET /{$}", func(w http.ResponseWriter, r *http.Request) {
		http.Redirect(w, r, "/index-classic.html", http.StatusFound)
	})
	for _, file := range []string{"index-classic.html", "speedtest.js", "speedtest_worker.js"} {
		mux.HandleFunc("GET /"+file, func(w http.ResponseWriter, r *http.Request) { http.ServeFileFS(w, r, root, file) })
	}
	mux.HandleFunc("GET /backend/getIP.php", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		w.Header().Set("Cache-Control", "no-store")
		io.WriteString(w, `{"processedString":"172.18.0.1","rawIspInfo":""}`)
	})
	mux.HandleFunc("GET /backend/empty.php", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Cache-Control", "no-store")
		w.WriteHeader(http.StatusOK)
	})
	mux.HandleFunc("POST /backend/empty.php", func(w http.ResponseWriter, r *http.Request) { upload(api, w, r, events) })
	downloads := make(chan struct{}, 5)
	mux.HandleFunc("GET /backend/garbage.php", func(w http.ResponseWriter, r *http.Request) {
		select {
		case downloads <- struct{}{}:
			defer func() { <-downloads }()
		default:
			now := time.Now().UnixMilli()
			http.Error(w, "busy", 429)
			json.NewEncoder(events).Encode(event{"download", now, now, 429, "error", 0, 0})
			return
		}
		garbage(w, r, events)
	})
	return mux
}

func garbage(w http.ResponseWriter, r *http.Request, events io.Writer) {
	start := time.Now().UnixMilli()
	raw := r.URL.Query().Get("ckSize")
	n, err := strconv.ParseUint(raw, 10, 64)
	if errors.Is(err, strconv.ErrRange) || n > 1024 {
		n = 1024
	} else if err != nil || n == 0 {
		n = 4
	}
	w.Header().Set("Content-Type", "application/octet-stream")
	w.Header().Set("Content-Disposition", "attachment; filename=random.dat")
	w.Header().Set("Cache-Control", "no-store")
	data := make([]byte, 1<<20)
	rand.Read(data)
	controller := http.NewResponseController(w)
	e := event{Event: "download", Started: start, Status: 200, Outcome: "complete", Length: int64(n) << 20}
	for range n {
		written, err := w.Write(data)
		e.Bytes += int64(written)
		if err == nil {
			err = controller.Flush()
		}
		if err != nil {
			e.Outcome = failure(r, err)
			break
		}
	}
	e.Ended = time.Now().UnixMilli()
	json.NewEncoder(events).Encode(e)
}

func failure(r *http.Request, err error) string {
	if errors.Is(err, os.ErrDeadlineExceeded) {
		return "error"
	}
	if r.Context().Err() != nil || errors.Is(err, io.ErrUnexpectedEOF) || errors.Is(err, syscall.ECONNRESET) || errors.Is(err, syscall.EPIPE) {
		return "cancelled"
	}
	return "error"
}

type countedBody struct {
	io.ReadCloser
	n   int64
	err error
}

func (b *countedBody) Read(p []byte) (int, error) {
	n, err := b.ReadCloser.Read(p)
	b.n += int64(n)
	b.err = err
	return n, err
}

// Hide the JSON acknowledgement while keeping net/http's read deadline available.
type reply struct {
	http.ResponseWriter
	status int
}

func (w *reply) Unwrap() http.ResponseWriter { return w.ResponseWriter }
func (w *reply) WriteHeader(code int)        { w.status = code; w.ResponseWriter.WriteHeader(code) }
func (w *reply) Write(p []byte) (int, error) {
	if w.status == 0 {
		w.Header().Del("Content-Type")
		w.WriteHeader(http.StatusOK)
	}
	if w.status == http.StatusOK {
		return len(p), nil
	}
	return w.ResponseWriter.Write(p)
}

type event struct {
	Event   string `json:"event"`
	Started int64  `json:"startedMs"`
	Ended   int64  `json:"endedMs"`
	Status  int    `json:"status"`
	Outcome string `json:"outcome"`
	Bytes   int64  `json:"bytes"`
	Length  int64  `json:"contentLength"`
}

func upload(api http.Handler, w http.ResponseWriter, r *http.Request, events io.Writer) {
	start := time.Now()
	body := &countedBody{ReadCloser: r.Body}
	r.Body = body
	r.URL.Path = "/api/upload"
	r.URL.RawPath = ""
	if len(r.Header.Values("Content-Type")) == 0 {
		r.Header.Set("Content-Type", "application/octet-stream")
	}
	if enc := r.Header.Values("Content-Encoding"); len(enc) == 1 && strings.EqualFold(enc[0], "identity") {
		r.Header.Del("Content-Encoding")
	}
	response := &reply{ResponseWriter: w}
	api.ServeHTTP(response, r)
	outcome := "error"
	if response.status == 200 {
		outcome = "complete"
	} else if response.status == 400 {
		outcome = failure(r, body.err)
	}
	json.NewEncoder(events).Encode(event{"upload", start.UnixMilli(), time.Now().UnixMilli(), response.status, outcome, body.n, r.ContentLength})
}
