package control

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"testing/fstest"
	"time"

	"github.com/TerryZhang95/wifi-test-all-in-one/internal/iperf"
)

func TestHistoryFiltersBeforePagination(t *testing.T) {
	h := &history{dir: t.TempDir()}
	at := time.Date(2026, 1, 8, 12, 0, 0, 0, time.UTC)
	var saved []snapshot
	for i := range 23 {
		s := record(at.Add(time.Duration(i) * time.Minute))
		if i%2 == 0 {
			s.Spec.Protocol, s.Spec.Bitrate = "tcp", 0
		}
		if i == 0 {
			// A missing protocol on an old record means TCP.
			s.Spec.Protocol, s.Phase = "", "cancelled"
			s.Note, s.Spec.Address = "AP 书房 + A&B", "192.0.2.10"
		}
		if err := h.save(&s); err != nil {
			t.Fatal(err)
		}
		saved = append(saved, s)
	}

	// Use a real private HTTP listener so +, & and non-ASCII notes make the
	// same round trip as the browser's URLSearchParams.
	host := httptest.NewUnstartedServer(nil)
	c := &controller{host: host.Listener.Addr().String(), token: "test-token", history: h}
	host.Config.Handler = c.bind(fstest.MapFS{}, iperf.New("")).Handler
	defer c.close()
	host.Start()
	defer host.Close()
	get := func(raw string, status int) page {
		t.Helper()
		r, err := http.NewRequest("GET", host.URL+"/api/native/history?"+raw, nil)
		if err != nil {
			t.Fatal(err)
		}
		r.Header.Set("X-WiFi-Token", c.token)
		resp, err := host.Client().Do(r)
		if err != nil {
			t.Fatal(err)
		}
		defer resp.Body.Close()
		if resp.StatusCode != status {
			t.Fatalf("query %q gave %d, want %d", raw, resp.StatusCode, status)
		}
		var got page
		if err := json.NewDecoder(resp.Body).Decode(&got); err != nil {
			t.Fatal(err)
		}
		if status == 200 && got.Records == nil {
			t.Fatal("missing records")
		}
		return got
	}

	first := get("", 200)
	second := get("before="+first.Next, 200)
	third := get("before="+second.Next, 200)
	if len(third.Records) != 3 || third.Records[2].ID != saved[0].ID {
		t.Fatal("target not on page three")
	}
	combined := url.Values{
		"from": {"2026-01-08T20:00:00+08:00"}, "to": {"2026-01-08T20:23:00+08:00"},
		"address": {"192.0.2.10"}, "protocol": {"tcp"}, "phase": {"cancelled"}, "note": {"ap 书房 + a&b"},
	}
	if got := get(combined.Encode(), 200); got.Next != "" || len(got.Records) != 1 ||
		got.Records[0].ID != saved[0].ID || got.Records[0].Spec.Protocol != "" {
		t.Fatalf("combined filters or old protocol changed: %+v", got)
	}
	for field, value := range map[string]string{"address": "192.0.2.1", "protocol": "udp", "phase": "error", "note": "missing"} {
		original := combined.Get(field)
		combined.Set(field, value)
		if got := get(combined.Encode(), 200); len(got.Records) != 0 || got.Next != "" {
			t.Errorf("ignored %s", field)
		}
		combined.Set(field, original)
	}
	a := get("protocol=tcp", 200)
	if len(a.Records) != 10 || a.Next != saved[4].ID {
		t.Fatal("wrong filtered boundary", len(a.Records), a.Next)
	}
	extra := record(at.Add(time.Hour))
	extra.Spec.Protocol, extra.Spec.Bitrate = "tcp", 0
	if err := h.save(&extra); err != nil {
		t.Fatal(err)
	}
	b := get("protocol=tcp&before="+a.Next, 200)
	if len(b.Records) != 2 || b.Next != "" || b.Records[0].ID != saved[2].ID || b.Records[1].ID != saved[0].ID {
		t.Fatal("newer record shifted filtered page")
	}
	get("protocol=udp&before="+a.Next, 409)
	if err := os.Remove(filepath.Join(h.dir, saved[4].FileName)); err != nil {
		t.Fatal(err)
	}
	get("protocol=tcp&before="+a.Next, 409)
	for _, raw := range []string{
		"to=2026-02-30T00:00:00Z", "from=2026-01-01", "from=2026-01-02T00:00:00Z&to=2026-01-01T00:00:00Z",
		"to=2026-01-01T00:00:00Z&from=2026-01-01T00:00:00Z",
		"to=2026-01-01T00:00:00%2B24:00", "from=2026-01-01T0:00:00Z",
		"protocol=tcp&protocol=udp", "before=a&before=b", "bad=oops", "address=192.0.2", "address=::1",
		"phase=running", "protocol=icmp", "note=", "note=%ff", "note=abc;ignored", "note=" + strings.Repeat("x", 241),
	} {
		get(raw, 400)
	}
}

func TestHistoryLocalDayBoundaries(t *testing.T) {
	h := &history{dir: t.TempDir()}
	// On the day clocks turn back, midnight to midnight spans 25 hours.
	q, err := parseHistoryQuery("from=2026-11-01T00:00:00-04:00&to=2026-11-02T00:00:00-05:00")
	if err != nil {
		t.Fatal(err)
	}
	for _, instant := range []time.Time{q.from.Add(-time.Nanosecond), *q.from, q.to.Add(-time.Nanosecond), *q.to} {
		s := record(instant.UTC())
		if err := h.save(&s); err != nil {
			t.Fatal(err)
		}
	}
	p, err := h.listMatching(q)
	if err != nil || len(p.Records) != 2 || !p.Records[0].SavedAt.Equal(q.to.Add(-time.Nanosecond)) || !p.Records[1].SavedAt.Equal(*q.from) {
		t.Fatal("local boundaries", p, err)
	}
}

func TestHistoryFilterCannotDisambiguateDuplicateID(t *testing.T) {
	h := &history{dir: t.TempDir()}
	s := record(time.Now())
	if err := h.save(&s); err != nil {
		t.Fatal(err)
	}
	s.FileName, s.Note = filename(s.SavedAt, 2), "unique"
	writeHistoryFixture(t, h.dir, s)
	p, err := h.listMatching(historyQuery{note: "unique"})
	if err != nil || len(p.Records) != 0 || p.Skipped != 2 {
		t.Fatal("ambiguous ID returned", p, err)
	}
}
