//go:build (!android && !ios) || !cgo

package control

import "time"

func recordTime(t time.Time) time.Time { return t }
