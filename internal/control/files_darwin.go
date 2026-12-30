//go:build darwin && cgo && !ios

package control

/*
#cgo CFLAGS: -x objective-c
#cgo LDFLAGS: -framework Foundation
#include <stdlib.h>
#import <Foundation/Foundation.h>
static int moveResultToTrash(const char *path) {
 @autoreleasepool {
  NSURL *url = [NSURL fileURLWithPath:[NSString stringWithUTF8String:path]];
  return [[NSFileManager defaultManager] trashItemAtURL:url resultingItemURL:NULL error:NULL];
 }
}
*/
import "C"

import (
	"errors"
	"os/exec"
	"unsafe"
)

func fileAction(action, path string) error {
	if action == "reveal" {
		return exec.Command("/usr/bin/open", "-R", path).Run()
	}
	p := C.CString(path)
	defer C.free(unsafe.Pointer(p))
	if C.moveResultToTrash(p) == 0 {
		return errors.New("could not move result to Trash")
	}
	return nil
}
