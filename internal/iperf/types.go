// Package iperf manages one local iPerf3 process per Manager at a time.
package iperf

import (
	"errors"
	"time"
)

var (
	ErrBusy     = errors.New("iperf manager busy or closed")
	ErrInvalid  = errors.New("invalid iperf specification")
	ErrNotFound = errors.New("no matching active iperf task")
)

type Spec struct {
	// Set by the host using its interface list. Never trust a client-supplied flag.
	LocalTarget bool   `json:"-"`
	Emulator    bool   `json:"-"`
	Role        string `json:"role"`
	Address     string `json:"address"`
	Direction   string `json:"direction"`
	Port        int    `json:"port"`
	Streams     int    `json:"streams"`
	Duration    int    `json:"duration"`
	Warmup      int    `json:"warmup"`
	Runs        int    `json:"runs"`
	Protocol    string `json:"protocol,omitempty"`
	Bitrate     int    `json:"bitrate,omitempty"` // UDP target in decimal Mbps
	Latency     bool   `json:"latency"`
}

type Snapshot struct {
	Echo           *EchoReport `json:"echo,omitempty"`
	ExternalServer bool        `json:"externalServer,omitempty"`
	ID             string      `json:"id"`
	Seq            uint64      `json:"seq"`
	Spec           Spec        `json:"spec"`
	Phase          string      `json:"phase"`
	Run            int         `json:"run"`
	Direction      string      `json:"direction"`
	Elapsed        float64     `json:"elapsed"`
	Mbps           *float64    `json:"mbps"`
	Results        []Result    `json:"results"`
	Error          string      `json:"error"`
	Peer           string      `json:"peer"`
	Samples        []Sample    `json:"samples"`
	LocalAddress   string      `json:"localAddress,omitempty"`
	PathChanged    bool        `json:"pathChanged"`
	IdleMs         *float64    `json:"idleMs,omitempty"`
	IdleReplies    int         `json:"idleReplies,omitempty"`
}

// Start and End reset for each measured direction. The absolute times use
// the same phase origin as the local radio sampler. Older files omit them.
type Sample struct {
	Run       int       `json:"run"`
	Direction string    `json:"direction"`
	Start     float64   `json:"start"`
	End       float64   `json:"end"`
	StartAt   time.Time `json:"startAt,omitzero"`
	EndAt     time.Time `json:"endAt,omitzero"`
	Mbps      float64   `json:"mbps"`
	Sender    bool      `json:"sender"`
}

type Result struct {
	Run           int      `json:"run"`
	Direction     string   `json:"direction"`
	Mbps          float64  `json:"mbps"`
	Seconds       float64  `json:"seconds"`
	Bytes         int64    `json:"bytes"`
	LoadedMs      *float64 `json:"loadedMs,omitempty"`
	LoadedReplies int      `json:"loadedReplies,omitempty"`
	PayloadBytes  int      `json:"payloadBytes,omitempty"`
	JitterMs      *float64 `json:"jitterMs,omitempty"`
	LostPackets   *int64   `json:"lostPackets,omitempty"`
	Packets       *int64   `json:"packets,omitempty"`
	LostPercent   *float64 `json:"lostPercent,omitempty"`
}
