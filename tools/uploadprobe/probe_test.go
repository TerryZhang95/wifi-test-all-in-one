package main

import (
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"testing/fstest"
	"time"

	"github.com/TerryZhang95/wifi-test-all-in-one/internal/server"
)

func TestSerialProbe(t *testing.T) {
	p := &probe{next: server.New(fstest.MapFS{"index.html": {Data: []byte("index")}})}
	s := httptest.NewUnstartedServer(p)
	s.Config.ConnContext = withConnection
	s.Start()
	defer s.Close()
	// Each one-nanosecond phase finishes after exactly one complete response.
	got, err := measure(s.URL+"/api/upload", 1<<20, 1, 1)
	if err != nil || got.Requests != 1 || got.Reused != 1 || got.Bytes != 1<<20 || got.Elapsed <= 0 || got.Mbps <= 0 {
		t.Fatalf("measurement %+v, err %v", got, err)
	}
	take := func() report {
		t.Helper()
		res, err := s.Client().Post(s.URL+"/debug/reset", "", nil)
		if err != nil {
			t.Fatal(err)
		}
		defer res.Body.Close()
		var r report
		if err := json.NewDecoder(res.Body).Decode(&r); err != nil {
			t.Fatal(err)
		}
		return r
	}
	stats := take()
	if stats.Connections != 1 || len(stats.Groups) != 2 || stats.Errors != 0 {
		t.Fatal(stats)
	}
	for i, g := range stats.Groups {
		if g.Block != 1<<20 || g.Bytes != 1<<20 || g.Requests != 1 || g.Reused != (i == 1) || g.Gaps != i || g.First < 0 || g.First > g.EOF || g.EOF > g.Return {
			t.Fatal(g)
		}
	}
	res, err := s.Client().Get(s.URL)
	if err != nil {
		t.Fatal(err)
	}
	data, err := io.ReadAll(res.Body)
	res.Body.Close()
	if err != nil || string(data) != "index" {
		t.Fatal(err, string(data))
	}
	for i := 0; i < 2; i++ {
		res, err = s.Client().Post(s.URL+"/api/upload", "application/octet-stream", strings.NewReader("x"))
		if err != nil {
			t.Fatal(err)
		}
		io.Copy(io.Discard, res.Body)
		res.Body.Close()
		if r := take(); r.Connections != 1 || len(r.Groups) != 1 || !r.Groups[0].Reused || r.Groups[0].Gaps != 0 {
			t.Fatal(r)
		}
	}
	res, err = s.Client().Post(s.URL+"/api/upload", "text/plain", strings.NewReader("x"))
	if err != nil {
		t.Fatal(err)
	}
	res.Body.Close()
	if r := take(); len(r.Groups) != 0 || r.Connections != 1 || r.Errors != 1 {
		t.Fatal(r)
	}
	if r := take(); len(r.Groups) != 0 || r.Connections != 0 || r.Errors != 0 {
		t.Fatal(r)
	}
}

func TestAcknowledgement(t *testing.T) {
	for _, body := range []string{`{"receivedBytes":1}`, `{"receivedBytes":2} incomplete`, `{"receivedBytes":2}`} {
		s := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			data, err := io.ReadAll(r.Body)
			if err != nil || string(data) != "\x00\x00" {
				t.Error(err, data)
			}
			time.Sleep(5 * time.Millisecond)
			io.WriteString(w, body)
		}))
		got, err := measure(s.URL, 2, 0, 1)
		s.Close()
		if body == `{"receivedBytes":2}` {
			if err != nil || got.Elapsed < 5 || got.Requests != 1 || got.Reused != 0 {
				t.Fatal(got, err)
			}
		} else if err == nil || got.Bytes != 0 {
			t.Fatal(got, err)
		}
	}
}
