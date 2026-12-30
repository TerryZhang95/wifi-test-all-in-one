//go:build linux && !android

package iperf

import (
	"os/exec"
	"runtime"
	"syscall"
)

func init() {
	startChild = startLinuxChild
}

func startLinuxChild(cmd *exec.Cmd) (func(), error) {
	// Linux ties Pdeathsig to the creating *thread*. Keep that thread alive
	// through Wait, even when a Go worker thread would otherwise retire.
	started := make(chan error)
	done := make(chan struct{})
	go func() {
		runtime.LockOSThread()
		defer runtime.UnlockOSThread()
		cmd.SysProcAttr = &syscall.SysProcAttr{Pdeathsig: syscall.SIGKILL, Setpgid: true}
		err := cmd.Start()
		started <- err
		if err == nil {
			<-done
		}
	}()
	return func() { close(done) }, <-started
}
