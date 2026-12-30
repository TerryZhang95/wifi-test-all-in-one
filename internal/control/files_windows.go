package control

import (
	"errors"
	"io/fs"
	"os"
	"path/filepath"
	"runtime"
	"syscall"
	"unsafe"
)

var (
	fileOperationClass = syscall.GUID{Data1: 0x3ad05575, Data2: 0x8857, Data3: 0x4850, Data4: [8]byte{0x92, 0x77, 0x11, 0xb8, 0x5b, 0xdb, 0x8e, 0x09}}
	fileOperationID    = syscall.GUID{Data1: 0x947aab5f, Data2: 0x0a5c, Data3: 0x4c13, Data4: [8]byte{0xb4, 0xd6, 0x4b, 0xf7, 0x83, 0x6f, 0xc9, 0xf8}}
	shellItemID        = syscall.GUID{Data1: 0x43826d1e, Data2: 0xe718, Data3: 0x42ee, Data4: [8]byte{0xbc, 0x55, 0xa1, 0xe2, 0x61, 0xc3, 0x7b, 0xfe}}
	ole                = syscall.NewLazyDLL("ole32.dll")
	shell              = syscall.NewLazyDLL("shell32.dll")
)

type shellItem struct{ methods *[3]uintptr }
type fileOperation struct{ methods *[23]uintptr }

func fileAction(action, path string) error {
	if !filepath.IsAbs(path) || (action != "delete" && action != "reveal") {
		return fs.ErrInvalid
	}
	info, err := os.Lstat(path)
	if err != nil {
		return err
	}
	if !info.Mode().IsRegular() {
		return fs.ErrInvalid
	}
	name, err := syscall.UTF16PtrFromString(path)
	if err != nil {
		return err
	}
	runtime.LockOSThread()
	defer runtime.UnlockOSThread()
	rc, _, _ := ole.NewProc("CoInitializeEx").Call(0, 2) // COINIT_APARTMENTTHREADED
	if int32(rc) < 0 {
		return errors.New("cannot initialize Windows Shell")
	}
	defer ole.NewProc("CoUninitialize").Call()
	if action == "reveal" {
		var item uintptr
		rc, _, _ = shell.NewProc("SHParseDisplayName").Call(uintptr(unsafe.Pointer(name)), 0, uintptr(unsafe.Pointer(&item)), 0, 0)
		if int32(rc) < 0 || item == 0 {
			return errors.New("cannot locate result")
		}
		defer ole.NewProc("CoTaskMemFree").Call(item)
		rc, _, _ = shell.NewProc("SHOpenFolderAndSelectItems").Call(item, 0, 0, 0)
		if int32(rc) < 0 {
			return errors.New("cannot reveal result")
		}
		return nil
	}
	// Refuse redirected network/removable storage. Never fall back to os.Remove.
	drive, _ := syscall.UTF16PtrFromString(filepath.VolumeName(path) + "\\")
	kind, _, _ := syscall.NewLazyDLL("kernel32.dll").NewProc("GetDriveTypeW").Call(uintptr(unsafe.Pointer(drive)))
	if kind != 3 {
		return errors.New("Recycle Bin requires a local fixed drive")
	}
	if err := recycle(name); err != nil {
		return err
	}
	if _, err := os.Lstat(path); !errors.Is(err, fs.ErrNotExist) {
		return errors.New("result still present after recycle")
	}
	return nil
}

func recycle(name *uint16) error {
	failure := errors.New("could not move result to Recycle Bin")
	var op *fileOperation
	rc, _, _ := ole.NewProc("CoCreateInstance").Call(uintptr(unsafe.Pointer(&fileOperationClass)), 0, 1, uintptr(unsafe.Pointer(&fileOperationID)), uintptr(unsafe.Pointer(&op)))
	if int32(rc) < 0 || op == nil {
		return failure
	}
	defer syscall.SyscallN(op.methods[2], uintptr(unsafe.Pointer(op))) // IUnknown::Release
	var item *shellItem
	rc, _, _ = shell.NewProc("SHCreateItemFromParsingName").Call(uintptr(unsafe.Pointer(name)), 0, uintptr(unsafe.Pointer(&shellItemID)), uintptr(unsafe.Pointer(&item)))
	if int32(rc) < 0 || item == nil {
		return failure
	}
	defer syscall.SyscallN(item.methods[2], uintptr(unsafe.Pointer(item)))
	// IFileOperation vtable, shobjidl_core.h. Recycle, fail early, suppress dialogs.
	const flags = 0x80000 | 0x100000 | 0x40 | 0x4 | 0x10 | 0x400
	rc, _, _ = syscall.SyscallN(op.methods[5], uintptr(unsafe.Pointer(op)), flags) // SetOperationFlags
	if int32(rc) < 0 {
		return failure
	}
	rc, _, _ = syscall.SyscallN(op.methods[18], uintptr(unsafe.Pointer(op)), uintptr(unsafe.Pointer(item)), 0) // DeleteItem
	if int32(rc) < 0 {
		return failure
	}
	rc, _, _ = syscall.SyscallN(op.methods[21], uintptr(unsafe.Pointer(op))) // PerformOperations
	if int32(rc) < 0 {
		return failure
	}
	var aborted int32
	rc, _, _ = syscall.SyscallN(op.methods[22], uintptr(unsafe.Pointer(op)), uintptr(unsafe.Pointer(&aborted))) // GetAnyOperationsAborted
	if int32(rc) < 0 || aborted != 0 {
		return failure
	}
	return nil
}
