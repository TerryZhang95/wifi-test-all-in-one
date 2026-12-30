//go:build (android || ios) && cgo

package control

// #include <time.h>
import "C"

import "time"

// Go defaults to UTC on both mobile targets. Read the device's offset at
// the event time, including daylight saving, without changing time.Local.
func recordTime(t time.Time) time.Time {
	seconds := C.time_t(t.Unix())
	var local C.struct_tm
	if C.localtime_r(&seconds, &local) == nil {
		return t
	}
	return t.In(time.FixedZone("", int(local.tm_gmtoff)))
}
