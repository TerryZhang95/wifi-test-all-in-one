package control

import (
	"encoding/json"
	"net"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"testing"
	"time"

	"github.com/TerryZhang95/wifi-test-all-in-one/internal/iperf"
	"github.com/TerryZhang95/wifi-test-all-in-one/internal/network"
)

func TestRadioSamplingClock(t *testing.T) {
	origin := time.Now()
	at := func(ms int) time.Time { return origin.Add(time.Duration(ms) * time.Millisecond) }
	// A slow read should not shift all subsequent samples. A new direction
	// has its own clock, even if a previous read was recent.
	for _, row := range []struct {
		now, last, since int
		due              bool
	}{
		{100, 0, 0, false}, {500, 0, 0, true}, {980, 900, 0, false},
		{1500, 900, 0, true}, {3000, 1500, 0, false}, {3500, 1500, 0, true},
		{4000, 3500, 3580, false}, {4100, 3500, 3580, true},
	} {
		if sampleDue(at(row.now), at(row.last), at(row.since)) != row.due {
			t.Fatal(row)
		}
	}
}

func TestTimelineHistory(t *testing.T) {
	h := &history{dir: t.TempDir()}
	origin := time.Now().UTC().Truncate(time.Second)
	s := record(origin.Add(251 * time.Second))
	s.StartedAt = origin
	s.Timeline = true
	s.Run, s.Spec.Runs, s.Spec.Duration = 3, 3, 30
	s.Note = strings.Repeat("测", 240)
	snr := 39
	wifi := &network.WiFi{RSSI: -56, Noise: -95, SNR: &snr, Channel: 149, Band: "5 GHz", Width: 160, PHY: "802.11ax", TxRate: 1729.25}
	for i := range 250 {
		start := origin.Add(time.Duration(i) * time.Second)
		run := min(i/60+1, 3)
		dir := "download"
		if i%60 >= 30 {
			dir = "upload"
		}
		item := wifiSample{At: start.Add(500 * time.Millisecond), Run: run, Direction: dir, Phase: "running", WiFi: wifi}
		if i < 180 {
			sec := float64(i % 30)
			s.Samples = append(s.Samples, iperf.Sample{Run: run, Direction: dir, Start: sec, End: sec + 1, StartAt: start, EndAt: start.Add(time.Second), Mbps: 123.45678, Sender: dir == "upload"})
			if i%30 == 0 {
				s.Results = append(s.Results, iperf.Result{Run: run, Direction: dir, Mbps: 123.45678, Seconds: 30, Bytes: 462962925})
			}
		} else {
			item.Phase = "pause"
			item.Direction = ""
		}
		s.WiFiSamples = append(s.WiFiSamples, item)
	}
	s.WiFiReport = summarizeWiFi(s.WiFiSamples)
	if err := h.save(&s); err != nil {
		t.Fatal(err)
	}
	fi, err := os.Stat(filepath.Join(h.dir, s.FileName))
	if err != nil || fi.Size() > maxRecord {
		t.Fatal(err)
	}
	t.Logf("180 intervals and 250 full radio samples: %d of %d bytes", fi.Size(), maxRecord)
	page, err := h.list("")
	if err != nil || len(page.Records) != 1 || !reflect.DeepEqual(s, page.Records[0]) {
		t.Fatal("timeline changed on disk", err)
	}
	// The marker is available even before iPerf3 reports any throughput.
	s = record(origin)
	s.Phase = "cancelled"
	s.Timeline = true
	s.WiFiSamples = []wifiSample{{At: origin, Run: 1, Phase: "latency", WiFi: wifi}}
	data, err := json.Marshal(s)
	if err != nil || !strings.Contains(string(data), `"timeline":true`) || !strings.Contains(string(data), `"direction":"","phase":"latency"`) {
		t.Fatal(string(data), err)
	}
}

// Cover all six measured windows and both pauses with only local UDP traffic.
// A Mac without an active radio must still have usable throughput intervals.
func TestDashboardTimeline(t *testing.T) {
	path := os.Getenv("IPERF3")
	if path == "" {
		t.Skip("set IPERF3 to the bundled binary")
	}
	ln, err := net.Listen("tcp4", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	port := ln.Addr().(*net.TCPAddr).Port
	ln.Close()
	c := &controller{history: &history{dir: t.TempDir()}}
	c.server.init(c, iperf.New(path))
	c.client.init(c, iperf.New(path))
	defer c.close()
	server := iperf.Spec{Role: "server", Address: "127.0.0.1", Port: port}
	if _, err := c.server.start(startRequest{Spec: server}, nil); err != nil {
		t.Fatal(err)
	}
	await := func(role *roleTask, phase string) snapshot {
		t.Helper()
		deadline := time.Now().Add(time.Minute + 10*time.Second)
		for {
			s := role.status()
			if s.Phase == phase {
				return s
			}
			if s.Phase == "error" || time.Now().After(deadline) {
				t.Fatalf("expected %s, got %s %s", phase, s.Phase, s.Error)
			}
			time.Sleep(50 * time.Millisecond)
		}
	}
	await(&c.server, "listening")
	spec := iperf.Spec{Role: "client", Protocol: "udp", Streams: 1, Bitrate: 1, Address: server.Address, Port: port, Duration: 5, Warmup: 1, Latency: true, Direction: "both", Runs: 3}
	first, err := c.client.start(startRequest{Spec: spec}, []endpoint{{Address: server.Address}})
	if err != nil || !first.Timeline {
		t.Fatal(err, first)
	}
	s := await(&c.client, "complete")
	if len(s.Results) != 6 || len(s.Samples) < 24 || !s.Timeline || !s.SelfTest {
		t.Fatal(s.Error, len(s.Samples))
	}
	seen := map[string]int{}
	for _, w := range s.WiFiSamples {
		if w.Run < 1 || w.Run > 3 || w.Phase == "" || w.At.Before(s.StartedAt) || w.At.After(s.SavedAt) {
			t.Fatal(w)
		}
		seen[w.Phase]++
	}
	matched := 0
	var previous iperf.Sample
	for _, p := range s.Samples {
		if p.StartAt.Before(s.StartedAt) || !p.StartAt.Before(p.EndAt) || p.EndAt.After(s.SavedAt.Add(100*time.Millisecond)) {
			t.Fatal(p)
		}
		if previous.Run != 0 && (previous.Run != p.Run || previous.Direction != p.Direction) {
			minGap := 900 * time.Millisecond
			if previous.Run != p.Run {
				minGap += 5 * time.Second
			}
			if p.StartAt.Sub(previous.EndAt) < minGap {
				t.Fatalf("missing warmup or pause between %+v and %+v", previous, p)
			}
		}
		previous = p
		for _, w := range s.WiFiSamples {
			if w.Phase == "running" && w.Run == p.Run && w.Direction == p.Direction && !w.At.Before(p.StartAt) && w.At.Before(p.EndAt) {
				matched++
				break
			}
		}
	}
	t.Logf("%d/%d throughput intervals with radio readings, phases %v", matched, len(s.Samples), seen)
	if seen["running"] > 0 && matched == 0 {
		t.Fatal("no aligned samples")
	}
	page, err := c.history.list("")
	if err != nil || len(page.Records) != 1 || !page.Records[0].Timeline || len(page.Records[0].WiFiSamples) != len(s.WiFiSamples) || len(page.Records[0].Samples) != len(s.Samples) {
		t.Fatal("missing persisted timeline", err)
	}
}
