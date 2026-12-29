package main

import (
	"context"
	"encoding/json"
	"io"
	"net"
	"net/http"
	"sync"
	"time"
)

type connKey struct{}

// Plain HTTP/1.1 processes requests on one connection serially.
type connection struct {
	used     bool
	previous time.Time
}

func withConnection(ctx context.Context, _ net.Conn) context.Context {
	return context.WithValue(ctx, connKey{}, &connection{})
}

type timedBody struct {
	io.ReadCloser
	first, eof time.Time
	n          int64
}

func (b *timedBody) Read(p []byte) (int, error) {
	n, err := b.ReadCloser.Read(p)
	b.n += int64(n)
	if n > 0 && b.first.IsZero() {
		b.first = time.Now()
	}
	if err == io.EOF {
		b.eof = time.Now()
	}
	return n, err
}

type group struct {
	Block    int64   `json:"blockBytes"`
	Reused   bool    `json:"reused"`
	Requests int     `json:"requests"`
	Bytes    int64   `json:"bytes"`
	First    float64 `json:"firstReadMs"`
	EOF      float64 `json:"eofMs"`
	Return   float64 `json:"returnMs"`
	Gap      float64 `json:"gapMs"`
	Gaps     int     `json:"gaps"`
}
type report struct {
	Connections int     `json:"connections"`
	Groups      []group `json:"groups"`
	Errors      int     `json:"errors"`
}
type probe struct {
	next  http.Handler
	mu    sync.Mutex
	stats report
	since time.Time
}

func ms(d time.Duration) float64 { return float64(d) / float64(time.Millisecond) }

func (p *probe) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	conn := r.Context().Value(connKey{}).(*connection)
	reused := conn.used
	conn.used = true
	if r.Method == "POST" && r.URL.Path == "/debug/reset" {
		if r.Header.Get("Origin") != "" || r.Header.Get("Sec-Fetch-Site") != "" {
			http.Error(w, "use curl", 403)
			return
		}
		w.Header().Set("Content-Type", "application/json")
		json.NewEncoder(w).Encode(p.reset())
		return
	}
	if r.Method != "POST" || r.URL.Path != "/api/upload" {
		p.next.ServeHTTP(w, r)
		return
	}
	body := &timedBody{ReadCloser: r.Body}
	r.Body = body
	start := time.Now()
	p.next.ServeHTTP(w, r)
	end := time.Now()
	prior := conn.previous
	conn.previous = end
	p.mu.Lock()
	defer p.mu.Unlock()
	if start.Before(p.since) {
		return
	}
	if prior.IsZero() || prior.Before(p.since) {
		p.stats.Connections++
	}
	if body.eof.IsZero() || body.n == 0 || w.Header().Get("Content-Type") != "application/json" {
		p.stats.Errors++
		return
	}
	g := p.stats.find(body.n, reused)
	g.Requests++
	g.Bytes += body.n
	g.First += ms(body.first.Sub(start))
	g.EOF += ms(body.eof.Sub(start))
	g.Return += ms(end.Sub(start))
	if !prior.IsZero() && !prior.Before(p.since) {
		g.Gaps++
		g.Gap += ms(start.Sub(prior))
	}
}

func (r *report) find(block int64, reused bool) *group {
	for i := range r.Groups {
		g := &r.Groups[i]
		if g.Block == block && g.Reused == reused {
			return g
		}
	}
	r.Groups = append(r.Groups, group{Block: block, Reused: reused})
	return &r.Groups[len(r.Groups)-1]
}

func (p *probe) reset() report {
	p.mu.Lock()
	defer p.mu.Unlock()
	r := p.stats
	p.stats = report{Groups: []group{}}
	p.since = time.Now()
	if r.Groups == nil {
		r.Groups = []group{}
	}
	for i := range r.Groups {
		g := &r.Groups[i]
		g.First /= float64(g.Requests)
		g.EOF /= float64(g.Requests)
		g.Return /= float64(g.Requests)
		if g.Gaps > 0 {
			g.Gap /= float64(g.Gaps)
		}
	}
	return r
}
