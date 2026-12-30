//go:build linux && !android

package iperf

import (
	"bufio"
	"context"
	"io"
	"os"
	"os/exec"
	"testing"
	"time"
)

func TestLinuxParentDeath(t *testing.T) {
	if os.Getenv("WIFI_TEST_CHILD_FIXTURE") == "1" {
		// Keep stdout open in the managed child. Its EOF lets the test
		// observe process death without sending signals to a numeric PID.
		child := exec.Command("/bin/sh", "-c", "echo ready; exec sleep 15")
		child.Stdout = os.Stdout
		release, err := startChild(child)
		if err != nil {
			t.Fatal(err)
		}
		defer release()
		t.Fatal("child exited before its parent", child.Wait())
	}
	ctx, cancel := context.WithTimeout(t.Context(), 8*time.Second)
	defer cancel()
	parent := exec.CommandContext(ctx, os.Args[0], "-test.run=^TestLinuxParentDeath$")
	parent.Env = append(os.Environ(), "WIFI_TEST_CHILD_FIXTURE=1")
	out, err := parent.StdoutPipe()
	if err != nil {
		t.Fatal(err)
	}
	if err := parent.Start(); err != nil {
		t.Fatal(err)
	}
	defer parent.Wait()
	if err := out.(*os.File).SetReadDeadline(time.Now().Add(5 * time.Second)); err != nil {
		t.Fatal(err)
	}
	reader := bufio.NewReader(out)
	if line, err := reader.ReadString('\n'); err != nil || line != "ready\n" {
		t.Fatal(line, err)
	}
	if err := parent.Process.Kill(); err != nil {
		t.Fatal(err)
	}
	if line, err := reader.ReadString('\n'); err != io.EOF || line != "" {
		t.Fatalf("managed child survived its parent: %q %v", line, err)
	}
}
