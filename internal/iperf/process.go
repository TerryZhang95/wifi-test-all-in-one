package iperf

import (
	"bufio"
	"context"
	"encoding/json"
	"os/exec"
	"strings"
	"time"
)

const (
	busy          = "The iPerf3 server is busy. Retry when the other test finishes."
	refused       = "Connection refused. Start the iPerf3 server and check the port."
	launchFailed  = "Cannot start iPerf3. Check the app installation."
	invalidOutput = "iPerf3 returned incomplete or invalid test data."
	exited        = "iPerf3 stopped unexpectedly. Check the connection and retry."
	timedOut      = "The test timed out. Check the connection and retry."
	portBusy      = "This port is already in use. Stop the other server or choose another port."
)

type event struct {
	received time.Time
	Event    string          `json:"event"`
	Data     json.RawMessage `json:"data"`
}

func (e event) message() string {
	var detail string
	_ = json.Unmarshal(e.Data, &detail)
	switch msg := strings.ToLower(detail); {
	case strings.Contains(msg, "address already in use"):
		return portBusy
	case strings.Contains(msg, "busy"):
		return busy
	case strings.Contains(msg, "refused"):
		return refused
	case strings.Contains(msg, "timed out"), strings.Contains(msg, "timeout"):
		return timedOut
	case strings.Contains(msg, "listener"), strings.Contains(msg, "bind"):
		return "Cannot listen on this address. Check the network interface and port."
	case strings.Contains(msg, "unable to connect"), strings.Contains(msg, "unreachable"):
		return "Cannot reach the iPerf3 server. Check the address and network."
	default:
		return exited
	}
}

// The reader owns Wait. A consumer that stops early must cancel and join it.
type process struct {
	pid     int
	events  chan event
	done    chan struct{}
	cancel  context.CancelFunc
	failure string // read only after events closes
}

// The Windows launcher attaches a kill-on-close job to each managed child.
var startChild = func(cmd *exec.Cmd) (func(), error) {
	return func() {}, cmd.Start()
}

func (m *Manager) launch(parent context.Context, args ...string) (*process, error) {
	ctx, cancel := context.WithCancel(parent)
	cmd := exec.CommandContext(ctx, m.path, append(args, "-4", "--json-stream", "--forceflush")...)
	out, err := cmd.StdoutPipe()
	if err != nil {
		cancel()
		return nil, err
	}
	release, err := startChild(cmd)
	if err != nil {
		cancel()
		return nil, err
	}
	p := &process{pid: cmd.Process.Pid, events: make(chan event), done: make(chan struct{}), cancel: cancel}
	go func() {
		defer close(p.done)
		defer release()
		defer close(p.events)
		scanner := bufio.NewScanner(out)
		scanner.Buffer(nil, 1<<20)
	read:
		for scanner.Scan() {
			e := event{received: time.Now()}
			if json.Unmarshal(scanner.Bytes(), &e) != nil || len(e.Data) == 0 || e.Event == "" {
				p.failure = invalidOutput
				cancel()
				break
			}
			select {
			case p.events <- e:
			case <-ctx.Done():
				break read
			}
		}
		if scanner.Err() != nil {
			p.failure = invalidOutput
			cancel()
		}
		if cmd.Wait() != nil && p.failure == "" {
			p.failure = exited
		}
	}()
	return p, nil
}

func (p *process) stop() {
	p.cancel()
	<-p.done
}
