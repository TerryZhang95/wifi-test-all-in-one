// Package iperf manages one local iPerf3 process at a time.
package iperf

import "errors"

var (
	ErrBusy     = errors.New("iperf manager busy or closed")
	ErrInvalid  = errors.New("invalid iperf specification")
	ErrNotFound = errors.New("no matching active iperf task")
)

type Spec struct {
	Role      string `json:"role"`
	Address   string `json:"address"`
	Direction string `json:"direction"`
	Port      int    `json:"port"`
	Streams   int    `json:"streams"`
	Duration  int    `json:"duration"`
	Warmup    int    `json:"warmup"`
	Runs      int    `json:"runs"`
}

type Snapshot struct {
	ID        string   `json:"id"`
	Seq       uint64   `json:"seq"`
	Spec      Spec     `json:"spec"`
	Phase     string   `json:"phase"`
	Run       int      `json:"run"`
	Direction string   `json:"direction"`
	Elapsed   float64  `json:"elapsed"`
	Mbps      *float64 `json:"mbps"`
	Results   []Result `json:"results"`
	Error     string   `json:"error"`
	Peer      string   `json:"peer"`
}

type Result struct {
	Run       int     `json:"run"`
	Direction string  `json:"direction"`
	Mbps      float64 `json:"mbps"`
	Seconds   float64 `json:"seconds"`
	Bytes     int64   `json:"bytes"`
}
