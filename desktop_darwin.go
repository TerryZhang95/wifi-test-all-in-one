//go:build desktop

package main

/*
#cgo LDFLAGS: -framework Cocoa
#include <stdlib.h>
void wifiWindow(void);
*/
import "C"

func runWindow() { C.wifiWindow() }

//export toggleServer
func toggleServer(active *C.int) *C.char {
	*active = 0
	if running != nil {
		stopServing()
		return C.CString("Click Start Server to share the test page on your network.")
	}
	message, ok := startServing(":8080")
	if ok {
		*active = 1
	}
	return C.CString(message)
}
