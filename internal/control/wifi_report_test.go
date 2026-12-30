package control

import (
	"bytes"
	"encoding/json"
	"math"
	"os"
	"path/filepath"
	"reflect"
	"slices"
	"testing"
	"time"

	"github.com/TerryZhang95/wifi-test-all-in-one/internal/network"
)

func TestWiFiReportUsesObservedFieldsAndTimes(t *testing.T) {
	first := time.Date(2026, 12, 31, 23, 59, 59, 0, time.UTC)
	last := first.Add(2 * time.Second)
	zero, high := 0, 40
	report := summarizeWiFi([]wifiSample{
		{At: first.Add(-time.Second)},
		{At: first, WiFi: &network.WiFi{PHY: "802.11ax", Band: "5 GHz", Channel: 36, Width: 80, RSSI: -57, Noise: -97, SNR: &high, TxRate: 1200.5}},
		{At: last, WiFi: &network.WiFi{PHY: "802.11ax", Band: "6 GHz", Channel: 5, Width: 160, RSSI: -65, TxRate: 800}},
		{At: first.Add(time.Second), WiFi: &network.WiFi{Band: "5 GHz", Channel: 36, Width: 80, SNR: &zero}},
		{At: last.Add(time.Second), WiFi: &network.WiFi{}},
	})
	if report == nil || report.SampleCount != 3 || report.FirstAt != first || report.LastAt != last ||
		!slices.Equal(report.PHY, []string{"802.11ax"}) || !slices.Equal(report.Band, []string{"5 GHz", "6 GHz"}) ||
		!slices.Equal(report.Channel, []int{36, 5}) || !slices.Equal(report.Width, []int{80, 160}) ||
		report.RSSI != (wifiMetric{2, -65, -61, -57}) || report.Noise != (wifiMetric{1, -97, -97, -97}) ||
		report.SNR != (wifiMetric{2, 0, 20, 40}) || report.TxRate != (wifiMetric{2, 800, 1000.25, 1200.5}) {
		t.Fatalf("unexpected summary %+v", report)
	}
}

func TestWiFiReportOmitsUnavailableData(t *testing.T) {
	if summarizeWiFi([]wifiSample{{}, {WiFi: &network.WiFi{TxRate: math.NaN()}}}) != nil {
		t.Fatal("empty readings became a report")
	}
	zero := 0
	raw, err := json.Marshal(summarizeWiFi([]wifiSample{{WiFi: &network.WiFi{SNR: &zero}}}))
	if err != nil || string(raw) != `{"sampleCount":1,"snr":{"count":1,"min":0,"avg":0,"max":0}}` {
		t.Fatalf("missing fields must be omitted without dropping zero SNR: %s %v", raw, err)
	}
}

func TestWiFiReportRoundTripAndLegacyHistory(t *testing.T) {
	at := time.Now().UTC().Truncate(time.Second)
	for _, legacy := range []bool{false, true} {
		h := &history{dir: t.TempDir()}
		s := record(at)
		s.SelfTest, s.Path = true, "Local Self-Test"
		s.WiFiSamples = []wifiSample{{At: at, WiFi: &network.WiFi{RSSI: -49, Channel: 36}}}
		expected := summarizeWiFi(s.WiFiSamples)
		if !legacy {
			s.WiFiReport = expected
		}
		if err := h.save(&s); err != nil {
			t.Fatal(err)
		}
		path := filepath.Join(h.dir, s.FileName)
		before, err := os.ReadFile(path)
		if err != nil || bytes.Contains(before, []byte(`"wifiReport"`)) == legacy {
			t.Fatalf("legacy=%v, unexpected saved report: %v", legacy, err)
		}
		page, err := h.list("")
		if err != nil || len(page.Records) != 1 {
			t.Fatalf("history unavailable: %v", err)
		}
		got := page.Records[0]
		if !reflect.DeepEqual(got.WiFiReport, expected) || !reflect.DeepEqual(got.WiFiSamples, s.WiFiSamples) ||
			!got.SelfTest || got.Path != s.Path {
			t.Fatalf("legacy=%v, lost report, raw readings, or path: %+v", legacy, got)
		}
		after, err := os.ReadFile(path)
		if err != nil || !bytes.Equal(before, after) {
			t.Fatalf("opening a record rewrote it: %v", err)
		}
	}
}
