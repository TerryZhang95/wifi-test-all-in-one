// Command uploadprobe compares serial loopback uploads against the real LAN API.
package main

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"io"
	"log"
	"net"
	"net/http"
	"net/http/httptrace"
	"os"
	"os/signal"
	"syscall"
	"time"

	"github.com/TerryZhang95/wifi-test-all-in-one/internal/server"
)

const addr = "127.0.0.1:18112"

func main() {
	if err := run(os.Args[1:]); err != nil {
		log.Fatal(err)
	}
}

func run(args []string) error {
	if len(args) > 0 {
		f := flag.NewFlagSet(args[0], flag.ContinueOnError)
		switch args[0] {
		case "serve":
			dir := f.String("dir", "web/dist", "static root")
			if err := f.Parse(args[1:]); err != nil {
				return err
			}
			if d, err := os.Stat(*dir); err != nil || !d.IsDir() {
				return fmt.Errorf("invalid static directory %q", *dir)
			}
			return serve(*dir)
		case "client":
			block := f.Int("block", 8<<20, "POST bytes (1048576 or 8388608)")
			warm := f.Duration("warmup", time.Second, "warm-up time")
			duration := f.Duration("duration", 10*time.Second, "measured time")
			if err := f.Parse(args[1:]); err != nil {
				return err
			}
			if (*block != 1<<20 && *block != 8<<20) || *warm < 0 || *duration <= 0 {
				return errors.New("invalid block size or duration")
			}
			result, err := measure("http://"+addr+"/api/upload", *block, *warm, *duration)
			if err != nil {
				return err
			}
			return json.NewEncoder(os.Stdout).Encode(result)
		}
	}
	return errors.New("usage: uploadprobe serve [-dir web/dist] | client [-block bytes] [-warmup 1s] [-duration 10s]")
}

func serve(dir string) error {
	p := &probe{next: server.New(os.DirFS(dir))}
	srv := &http.Server{
		Addr: addr, Handler: p, ConnContext: withConnection,
		ReadHeaderTimeout: 5 * time.Second, ReadTimeout: 20 * time.Second,
		WriteTimeout: server.WriteTimeout, IdleTimeout: 30 * time.Second,
	}
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	ln, err := net.Listen("tcp", addr)
	if err != nil {
		return err
	}
	done := make(chan error, 1)
	go func() { done <- srv.Serve(ln) }()
	log.Printf("Serving http://%s/", addr)
	select {
	case err := <-done:
		return err
	case <-ctx.Done():
		grace, cancel := context.WithTimeout(context.Background(), 20*time.Second)
		defer cancel()
		if err := srv.Shutdown(grace); err != nil {
			return err
		}
		return json.NewEncoder(os.Stdout).Encode(p.reset())
	}
}

type result struct {
	Block    int     `json:"blockBytes"`
	Requests int     `json:"requests"`
	Bytes    int64   `json:"bytes"`
	Elapsed  float64 `json:"elapsedMs"`
	Mbps     float64 `json:"mbps"`
	Reused   int     `json:"reused"`
}

func measure(url string, block int, warm, duration time.Duration) (result, error) {
	c := http.Client{
		Transport:     &http.Transport{MaxConnsPerHost: 1},
		Timeout:       15 * time.Second,
		CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse },
	}
	defer c.CloseIdleConnections()
	data := make([]byte, block)
	var r result
	ctx := httptrace.WithClientTrace(context.Background(), &httptrace.ClientTrace{GotConn: func(info httptrace.GotConnInfo) {
		if info.Reused {
			r.Reused++
		}
	}})
	for _, period := range []time.Duration{warm, duration} {
		r = result{Block: block}
		start := time.Now()
		var elapsed time.Duration
		for elapsed < period {
			req, err := http.NewRequestWithContext(ctx, http.MethodPost, url, bytes.NewReader(data))
			if err != nil {
				return result{}, err
			}
			req.Header.Set("Content-Type", "application/octet-stream")
			res, err := c.Do(req)
			if err != nil {
				return result{}, err
			}
			body, err := io.ReadAll(io.LimitReader(res.Body, 4097))
			res.Body.Close()
			var ack struct {
				Received int `json:"receivedBytes"`
			}
			if err != nil || len(body) > 4096 || res.StatusCode != 200 || res.Proto != "HTTP/1.1" || json.Unmarshal(body, &ack) != nil || ack.Received != block {
				return result{}, fmt.Errorf("invalid upload acknowledgement (%s, %d bytes acknowledged)", res.Status, ack.Received)
			}
			r.Requests++
			r.Bytes += int64(ack.Received)
			elapsed = time.Since(start)
		}
		if elapsed > 0 {
			r.Elapsed = ms(elapsed)
			r.Mbps = float64(r.Bytes) * 8 / elapsed.Seconds() / 1e6
		}
	}
	return r, nil
}
