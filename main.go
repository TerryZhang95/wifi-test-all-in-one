package main

import (
	"embed"
	"io/fs"
	"log"
	"net/http"
	"time"

	"github.com/TerryZhang95/wifi-test-all-in-one/internal/server"
)

//go:embed web/dist
var assets embed.FS

func newHTTPServer() *http.Server {
	root, err := fs.Sub(assets, "web/dist")
	if err != nil {
		log.Fatal(err)
	}
	return &http.Server{
		Handler:           server.New(root),
		ReadHeaderTimeout: 5 * time.Second,
		ReadTimeout:       20 * time.Second,
		WriteTimeout:      server.WriteTimeout,
		IdleTimeout:       30 * time.Second,
	}
}
