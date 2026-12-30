//go:build libiperf && cgo

package iperf

/*
#cgo LDFLAGS: -liperf -lm
#include <stdlib.h>
#include <mobile_iperf.h>
*/
import "C"

import (
	"context"
	"encoding/json"
	"runtime/cgo"
	"time"
	"unsafe"
)

// NewEmbedded returns a client-only manager backed by the mobile/engine
// static archive. It never invokes the CLI, listener probes or ping.
func NewEmbedded() *Manager {
	m := New("")
	m.embedded = launchEmbedded
	return m
}

// libiperf timers and error state are shared by all managers in this process.
var nativeClient = make(chan struct{}, 1)
var retryAfter time.Time // protected by nativeClient

type eventSink struct {
	ctx context.Context
	p   *process
}

//export wifiIperfEvent
func wifiIperfEvent(handle C.uintptr_t, line *C.char) {
	sink := cgo.Handle(handle).Value().(eventSink)
	e := event{received: time.Now()}
	if json.Unmarshal([]byte(C.GoString(line)), &e) != nil {
		sink.p.failure = invalidOutput
		sink.p.cancel()
		return
	}
	select {
	case sink.p.events <- e:
	case <-sink.ctx.Done():
	}
}

func launchEmbedded(parent context.Context, s Spec, dir string) (*process, error) {
	ctx, cancel := context.WithCancel(parent)
	p := &process{events: make(chan event), done: make(chan struct{}), cancel: cancel}
	go func() {
		defer close(p.done)
		defer close(p.events)
		select {
		case nativeClient <- struct{}{}:
			defer func() { <-nativeClient }()
		case <-ctx.Done():
			return
		}
		// On cancellation a persistent peer tears down its listener while
		// unwinding the old test. Defer the next attempt, not Cancel itself.
		if delay := time.Until(retryAfter); delay > 0 {
			select {
			case <-time.After(delay):
			case <-ctx.Done():
				return
			}
		}
		handle := cgo.NewHandle(eventSink{ctx, p})
		defer handle.Delete()
		host := C.CString(s.Address)
		defer C.free(unsafe.Pointer(host))
		reverse := C.int(0)
		if dir == "download" {
			reverse = 1
		}
		C.wifi_iperf_begin(C.uintptr_t(handle))
		interrupted := make(chan struct{})
		stop := context.AfterFunc(ctx, func() {
			C.wifi_iperf_cancel()
			close(interrupted)
		})
		rc := C.wifi_iperf_run(host, C.int(s.Port), reverse, C.int(s.Duration), C.int(s.Warmup), C.int(s.Streams), C.int(s.Bitrate), udpPayload)
		if !stop() {
			<-interrupted
			retryAfter = time.Now().Add(250 * time.Millisecond)
		}
		if rc != 0 && p.failure == "" {
			p.failure = exited
		}
	}()
	return p, nil
}
