package control

import (
	"path/filepath"
	"slices"
	"testing"
	"testing/fstest"
	"time"

	"github.com/TerryZhang95/wifi-test-all-in-one/internal/iperf"
	"github.com/TerryZhang95/wifi-test-all-in-one/internal/network"
)

func localMobile(t *testing.T, platform, prefixes string) *Mobile {
	t.Helper()
	dir := t.TempDir()
	app, err := NewMobile("127.0.0.1:8080", fstest.MapFS{}, iperf.New(""), "3", dir, prefixes, platform)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(app.Close)
	if iperf.EchoQA {
		dir = filepath.Join(dir, "EchoQA")
	}
	if app.owner.history.dir != filepath.Join(dir, "Results") {
		t.Fatal("test data not isolated")
	}
	return app
}

func TestMobilePathRequiresAnUnambiguousSource(t *testing.T) {
	app := localMobile(t, "ios", "192.0.2.3/24|Wi-Fi|emulator,192.0.2.4/24|Ethernet|emulator,"+
		"192.0.2.5/24,192.0.2.6/24|Wi-Fi,192.0.2.6/24|Ethernet,192.0.2.7/24|Wi-Fi,192.0.2.7/24|Wi-Fi")
	for source, path := range map[string]string{
		"": "Unknown", "192.0.2.3": "Wi-Fi", "192.0.2.4": "Ethernet",
		"192.0.2.5": "Unknown", "192.0.2.6": "Unknown", "192.0.2.7": "Unknown", "192.0.2.8": "Unknown",
	} {
		if got := app.owner.inspectNetwork("192.0.2.9", source); got != (network.Info{Path: path}) {
			t.Fatalf("source %q: %+v", source, got)
		}
	}
	r := &app.owner.client
	r.current.StartedAt = time.Now()
	for _, source := range []string{"", "", "192.0.2.3"} {
		r.sample(app.owner.inspectNetwork("", source), iperf.PhaseClock{})
	}
	if r.pathSource != "emulator" || r.current.Path != "Wi-Fi" || r.current.PathChanged {
		t.Fatalf("first source was treated as a network change: %+v", r.current)
	}
	r.sample(app.owner.inspectNetwork("", "192.0.2.4"), iperf.PhaseClock{})
	if !r.current.PathChanged || r.current.Path != "Ethernet" {
		t.Fatalf("lost route change: %+v", r.current)
	}
}

func TestMobileRadioFollowsLiveSourceAndTask(t *testing.T) {
	app := localMobile(t, "android", "192.0.2.3/24|Wi-Fi|emulator,192.0.2.4/24|Ethernet|emulator")
	r := &app.owner.client
	r.current = record(time.Now())
	r.current.StartedAt = time.Now()
	r.timer = time.AfterFunc(time.Hour, func() {})
	defer r.timer.Stop()
	clock := iperf.PhaseClock{LocalAddress: "192.0.2.3", Run: 1, Direction: "download", Phase: "running"}
	target := r.radioTarget(clock)
	if target != r.current.ID+",192.0.2.3" || r.radioTarget(iperf.PhaseClock{LocalAddress: "192.0.2.4"}) != "" {
		t.Fatal("unexpected radio target", target)
	}
	r.observeRadio(clock, "stale,192.0.2.3", -50, 2412, 10, 20)
	r.observeRadio(clock, target, -127, -1, -1, -1)
	if r.current.WiFi != nil || len(r.current.WiFiSamples) != 0 {
		t.Fatal("accepted stale or unavailable reading")
	}
	r.observeRadio(clock, target, -45, 2412, 12, -1)
	r.sample(app.owner.inspectNetwork("", clock.LocalAddress), clock)
	if r.current.WiFi == nil || r.current.WiFi.RSSI != -45 || len(r.current.WiFiSamples) != 1 {
		t.Fatal("route tick lost or duplicated the latest radio reading")
	}
	r.observeRadio(clock, target, 0, 0, 0, 0)
	if r.current.WiFi != nil || len(r.current.WiFiSamples) != 1 {
		t.Fatal("missing reading was replaced by the previous value")
	}
	clock.Run, clock.Direction = 2, "upload"
	r.observeRadio(clock, target, -75, 5180, 0, 40)
	samples := r.current.WiFiSamples
	if len(samples) != 2 || samples[0].Direction != "download" || samples[1].Direction != "upload" ||
		samples[1].Run != 2 || samples[1].Phase != "running" || samples[1].At.Before(samples[0].At) {
		t.Fatalf("unexpected timeline: %+v", samples)
	}
	summary := summarizeWiFi(samples)
	if summary == nil || summary.Source != "emulator" || summary.RSSI != (wifiMetric{2, -75, -60, -45}) ||
		summary.RxRate != (wifiMetric{1, 40, 40, 40}) || summary.TxRate != (wifiMetric{1, 12, 12, 12}) ||
		!slices.Equal(summary.Frequency, []int{2412, 5180}) {
		t.Fatalf("incorrect report: %+v", summary)
	}
	clock.PathChanged = true
	r.observeRadio(clock, target, -44, 5805, 120, 140)
	if r.radioTarget(clock) != "" || len(r.current.WiFiSamples) != 2 {
		t.Fatal("continued reading the previous source after engine route change")
	}
	clock.PathChanged = false
	app.NetworkChanged()
	ms := 3.0
	engine := iperf.Snapshot{Echo: &iperf.EchoReport{}, IdleMs: &ms, Results: []iperf.Result{{LoadedMs: &ms}}}
	out := r.enrich(engine)
	if r.radioTarget(clock) != "" || !out.PathChanged || out.WiFi != nil || out.Echo != nil ||
		out.IdleMs != nil || out.Results[0].LoadedMs != nil || engine.Results[0].LoadedMs == nil {
		t.Fatal("stale live data after bridge session change")
	}
}

// The synthetic iOS fixture exists only in this test. No iOS bridge or
// production HTTP route can feed made-up measurements into a task.
func TestMobileSyntheticHistory(t *testing.T) {
	app := localMobile(t, "ios", "192.0.2.3/24|Wi-Fi|emulator")
	r := &app.owner.client
	r.current = record(time.Now())
	r.current.StartedAt, r.current.PathSource = time.Now(), r.pathSource
	r.current.LocalAddress = "192.0.2.3"
	r.sample(network.Info{Path: "Unknown"}, iperf.PhaseClock{})
	for _, value := range []int{-45, -75} {
		r.sample(network.Info{Path: "Wi-Fi", WiFi: &network.WiFi{Source: "synthetic", RSSI: value, RxRate: 12}},
			iperf.PhaseClock{Run: 1, Direction: "download", Phase: "running"})
	}
	r.finish(r.current.Snapshot)
	list, err := app.owner.history.list("")
	if err != nil || len(list.Records) != 1 {
		t.Fatal(err, len(list.Records))
	}
	s := list.Records[0]
	if s.PathSource != "emulator" || s.PathChanged || s.Path != "Wi-Fi" || s.WiFiReport == nil ||
		s.WiFiReport.Source != "synthetic" || len(s.WiFiSamples) != 2 || s.WiFiSamples[1].WiFi.RSSI != -75 ||
		s.WiFiSamples[0].WiFi.Source != "synthetic" || s.WiFiReport.RSSI.Avg != -60 || s.WiFiReport.RxRate.Count != 2 {
		t.Fatalf("lost provenance, path or metrics: %+v", s)
	}
	if r.radioTarget(iperf.PhaseClock{LocalAddress: s.LocalAddress}) != "" {
		t.Fatal("completed task still accepting radio readings")
	}
}
