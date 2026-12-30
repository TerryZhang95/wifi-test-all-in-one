// Package winapi locates optional Windows system libraries without searching
// the application's working directory.
package winapi

import (
	"path/filepath"
	"syscall"
	"unsafe"
)

func Library(name string) *syscall.LazyDLL {
	var dir [syscall.MAX_PATH]uint16
	n, _, _ := syscall.NewLazyDLL("kernel32.dll").NewProc("GetSystemDirectoryW").Call(uintptr(unsafe.Pointer(&dir[0])), uintptr(len(dir)))
	if n == 0 || n >= uintptr(len(dir)) {
		return nil
	}
	return syscall.NewLazyDLL(filepath.Join(syscall.UTF16ToString(dir[:]), name))
}
