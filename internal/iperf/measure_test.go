package iperf

import (
	"encoding/json"
	"errors"
	"slices"
	"strings"
	"testing"
	"time"
)

func TestUDPArgs(t *testing.T) {
	s := clientSpec(5201)
	s.Streams, s.Protocol, s.Bitrate = 1, "udp", 1000
	args := clientArgs(s, "download")
	if !s.valid() || !slices.Equal(args[len(args)-6:], []string{"-u", "-b", "1000M", "-l", "1200", "-R"}) {
		t.Fatal(args)
	}
	for _, bad := range []Spec{
		{Protocol: "tcp", Streams: 1, Bitrate: 10},
		{Protocol: "sctp", Streams: 1},
		{Protocol: "udp", Streams: 3, Bitrate: 10},
		{Protocol: "udp", Streams: 1},
		{Protocol: "udp", Streams: 1, Bitrate: -1},
		{Protocol: "udp", Streams: 1, Bitrate: 1001},
	} {
		s.Streams, s.Protocol, s.Bitrate = bad.Streams, bad.Protocol, bad.Bitrate
		if s.valid() {
			t.Fatalf("bad client accepted %+v", s)
		}
	}
	s = Spec{Role: "server", Address: s.Address, Port: s.Port, Latency: true}
	if s.valid() {
		t.Fatal("server latency flag accepted")
	}
}

func TestUDPReceiver(t *testing.T) {
	const good = `{"sum_received":{"bytes":10800,"seconds":5,"bits_per_second":17280,"packets":10,"lost_packets":1,"lost_percent":10,"jitter_ms":0.5,"sender":false}}`
	const loss = `{"sum_received":{"bytes":0,"seconds":5,"bits_per_second":0,"packets":10,"lost_packets":10,"lost_percent":100,"jitter_ms":0,"sender":false}}`
	for _, test := range []struct {
		raw string
		ok  bool
	}{
		{good, true}, {loss, true},
		{strings.Replace(good, `"sender":false`, `"sender":true`, 1), false},
		{strings.Replace(good, `"jitter_ms":0.5,`, "", 1), false},
		{strings.Replace(good, `"packets":10`, `"packets":0`, 1), false},
		{strings.Replace(good, `"lost_packets":1`, `"lost_packets":11`, 1), false},
		{strings.Replace(good, `"lost_percent":10`, `"lost_percent":0`, 1), false},
		{strings.Replace(good, `"lost_percent":10,`, "", 1), false},
		{strings.Replace(loss, `"bits_per_second":0,`, "", 1), false},
		{strings.Replace(loss, `"bytes":0`, `"bytes":1`, 1), false},
	} {
		var data report
		if err := json.Unmarshal([]byte(test.raw), &data); err != nil {
			t.Fatal(err)
		}
		got, ok := data.result(Spec{Protocol: "udp", Duration: 5})
		if ok != test.ok {
			t.Fatal(test.raw, got)
		}
		if ok && (*got.LostPackets != *data.Received.Lost || *got.JitterMs != *data.Received.Jitter || *got.Packets != 10 || *got.LostPercent != *data.Received.LostPercent) {
			t.Fatal(got)
		}
	}
}

func TestPingMedian(t *testing.T) {
	const replies = `PING 127.0.0.1 (127.0.0.1): 56 data bytes
64 bytes from 127.0.0.1: icmp_seq=0 ttl=64 time=1 ms
64 bytes from 127.0.0.1: icmp_seq=1 ttl=64 time=100 ms
64 bytes from 127.0.0.1: icmp_seq=1 ttl=64 time=1 ms (DUP!)
64 bytes from 127.0.0.2: icmp_seq=2 ttl=64 time=3 ms
64 bytes from 127.0.0.1: icmp_seq=2 ttl=64 time=NaN ms
64 bytes from 127.0.0.1: icmp_seq=4 ttl=64 time=4.5 ms
`
	host := "127.0.0.1"
	r := parsePing(replies, host, 5)
	if r.ms == nil || *r.ms != 4.5 || r.replies != 3 {
		t.Fatal(r)
	}
	r = parsePing(replies+"64 bytes from 127.0.0.1: icmp_seq=3 ttl=64 time=5.5 ms", host, 5)
	if r.ms == nil || *r.ms != 5 || r.replies != 4 {
		t.Fatal(r)
	}
	if parsePing(replies, host, 6).ms != nil || parsePing("", host, 5).ms != nil || parsePing(replies, host, 2).ms != nil {
		t.Fatal("insufficient replies produced an RTT")
	}
}

func TestSamplesAndSource(t *testing.T) {
	const multi = `{"event":"start","data":{"connected":[{"local_host":"127.0.0.1"},{"local_host":"127.0.0.2"}]}}`
	const warm = `{"event":"interval","data":{"sum":{"start":0,"end":1,"omitted":true,"bits_per_second":9999999}}}`
	const sample = `{"event":"interval","data":{"sum":{"start":0.001,"end":1.002,"omitted":false,"bits_per_second":1500000,"sender":true}}}`
	m := fake(t, emit(multi, warm, sample, final))
	s := clientSpec(5201)
	s.Direction = "upload"
	start(t, m, s)
	got := await(t, m, "complete", 3*time.Second)
	want := Sample{Run: 1, Direction: "upload", Start: 0.001, End: 1.002, Mbps: 1.5, Sender: true}
	if len(got.Samples) != 1 || got.Samples[0].StartAt.IsZero() || got.Samples[0].EndAt.Sub(got.Samples[0].StartAt) != 1001*time.Millisecond {
		t.Fatal(got.Samples)
	}
	want.StartAt, want.EndAt = got.Samples[0].StartAt, got.Samples[0].EndAt
	if got.Samples[0] != want || !got.PathChanged || got.LocalAddress != "127.0.0.1" || got.IdleMs != nil || got.Results[0].LoadedMs != nil {
		t.Fatal(got)
	}
}

func TestFinishObserver(t *testing.T) {
	for _, phase := range []string{"complete", "error", "cancelled"} {
		t.Run(phase, func(t *testing.T) {
			script := map[string]string{"complete": emit(first, final), "error": emit(first), "cancelled": "exec sleep 20"}[phase]
			m := fake(t, script)
			s := clientSpec(5201)
			s.Direction = "download"
			var observed []Snapshot
			m.SetOnFinish(func(snapshot Snapshot) {
				if _, err := m.Start(s); !errors.Is(err, ErrBusy) {
					t.Error(err)
				}
				if previous := m.Snapshot(); previous.Seq >= snapshot.Seq || previous.Phase == snapshot.Phase {
					t.Error(previous)
				}
				observed = append(observed, snapshot)
				if len(snapshot.Results) > 0 {
					snapshot.Results[0].Mbps = -1
				}
			})
			task := start(t, m, s)
			if phase == "cancelled" {
				m.Close()
			}
			got := await(t, m, phase, 3*time.Second)
			if len(observed) != 1 || observed[0].ID != task.ID || observed[0].Phase != phase || observed[0].Seq != got.Seq {
				t.Fatal(observed)
			}
			if len(got.Results) > 0 && got.Results[0].Mbps < 0 {
				t.Fatal("observer mutated manager")
			}
		})
	}
}

func TestTCPUploadReceiver(t *testing.T) {
	var data report
	const tcp = `{"sum_received":{"bytes":1000,"seconds":5,"bits_per_second":1600,"sender":true}}`
	if err := json.Unmarshal([]byte(tcp), &data); err != nil {
		t.Fatal(err)
	}
	if got, ok := data.result(Spec{Protocol: "tcp", Duration: 5}); !ok || got.Bytes != 1000 {
		t.Fatal(got)
	}
}

func TestTimelineRetryAndCancel(t *testing.T) {
	const measured = `{"event":"interval","data":{"sum":{"start":0.012345,"end":1.00023,"omitted":false,"bits_per_second":1000000,"sender":false}}}`
	m := fake(t, `if [ ! -f "$0.retried" ]; then
		: > "$0.retried"
		echo '{"event":"error","data":"server busy"}'
		exit 0
	fi`, emit(first, measured), "exec sleep 20")
	s := clientSpec(5201)
	s.Warmup, s.Direction = 0, "download"
	launched := time.Now()
	task := start(t, m, s)
	await(t, m, "running", 4*time.Second)
	clock := m.Clock()
	if clock.Since.Sub(launched) < 250*time.Millisecond || clock.Run != 1 || clock.Direction != "download" {
		t.Fatalf("measured origin predates retry: %+v", clock)
	}
	deadline := time.Now().Add(time.Second)
	for len(m.Snapshot().Samples) == 0 && time.Now().Before(deadline) {
		time.Sleep(time.Millisecond)
	}
	if err := m.Cancel(task.ID); err != nil {
		t.Fatal(err)
	}
	got := m.Snapshot()
	if got.Phase != "cancelled" || len(got.Samples) != 1 || len(got.Results) > 0 {
		t.Fatal(got)
	}
	p := got.Samples[0]
	if p.StartAt.Sub(clock.Since) != 12345*time.Microsecond || p.EndAt.Sub(clock.Since) != 1000230*time.Microsecond {
		t.Fatal(p)
	}
}
