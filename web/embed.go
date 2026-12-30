//go:build libiperf && cgo

// Package web embeds the production dashboard for the native mobile bridge.
package web

import "embed"

//go:embed dist
var Assets embed.FS
