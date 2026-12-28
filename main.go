package main

import (
	"embed"
	"io/fs"
	"log"
	"net/http"
)

//go:embed web/dist
var assets embed.FS

func main() {
	root, err := fs.Sub(assets, "web/dist")
	if err != nil {
		log.Fatal(err)
	}
	log.Fatal(http.ListenAndServe("127.0.0.1:18083", http.FileServer(http.FS(root))))
}
