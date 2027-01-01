//go:build echoqa && libiperf && cgo

package iperf

import (
	"encoding/json"
	"os"
	"testing"
	"time"
)

// Requires a companion already listening on the host loopback echo port.
func TestEmbeddedEchoTrials(t *testing.T) {
	if os.Getenv("WIFI_TEST_ECHO_TRIALS") != "1" {
		t.Skip("requires the QA companion")
	}
	server := New(loopback(t))
	defer server.Close()
	e := endpoint(t)
	start(t, server, e)
	await(t, server, "listening", 3*time.Second)
	m := NewEmbedded()
	defer m.Close()
	for _, protocol := range []string{"tcp", "udp"} {
		s := clientSpec(e.Port)
		s.Protocol = protocol
		s.Streams = 1
		if protocol == "udp" {
			s.Bitrate = 10
		}
		for attempt := 1; attempt <= 3; attempt++ {
			start(t, m, s)
			got := await(t, m, "complete", 23*time.Second)
			if got.Echo == nil || got.Echo.Idle.MedianMS == nil || len(got.Echo.Loaded) != 2 ||
				got.Echo.Loaded[0].DeltaMS == nil || got.Echo.Loaded[1].DeltaMS == nil || got.IdleMs != nil {
				t.Fatalf("invalid result: %+v", got.Echo)
			}
			data, err := json.Marshal(got.Echo)
			if err != nil {
				t.Fatal(err)
			}
			t.Logf("ECHO %s %d %s", protocol, attempt, data)
		}
	}
}
