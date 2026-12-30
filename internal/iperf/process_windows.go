package iperf

import (
	"os/exec"
	"syscall"
	"unsafe"
)

// Never put the launcher or the user's browser in a job. Attach only the
// process whose handle came from cmd.Start. On restrictive hosts nested
// jobs may be unavailable. CommandContext still controls normal shutdown.
func startWindowsChild(cmd *exec.Cmd) (func(), error) {
	cmd.SysProcAttr = &syscall.SysProcAttr{HideWindow: true, CreationFlags: 0x08000000} // CREATE_NO_WINDOW
	if err := cmd.Start(); err != nil {
		return nil, err
	}
	kernel := syscall.NewLazyDLL("kernel32.dll")
	job, _, _ := kernel.NewProc("CreateJobObjectW").Call(0, 0)
	if job == 0 {
		return func() {}, nil
	}
	release := func() { syscall.CloseHandle(syscall.Handle(job)) }
	// JOBOBJECT_EXTENDED_LIMIT_INFORMATION on x64, with LimitFlags at byte 16.
	var info [18]uint64
	info[2] = 0x2000 // JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE
	ok, _, _ := kernel.NewProc("SetInformationJobObject").Call(job, 9, uintptr(unsafe.Pointer(&info)), unsafe.Sizeof(info))
	if ok != 0 {
		var assigned uintptr
		err := cmd.Process.WithHandle(func(handle uintptr) {
			assigned, _, _ = kernel.NewProc("AssignProcessToJobObject").Call(job, handle)
		})
		if err == nil && assigned != 0 {
			return release, nil
		}
	}
	release()
	return func() {}, nil
}
