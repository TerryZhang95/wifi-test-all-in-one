//go:build !desktop

package main

import (
	"flag"
	"fmt"
	"log"
	"net"
)

func main() {
	addr := flag.String("addr", ":8080", "HTTP listen address (host:port)")
	flag.Parse()
	srv := newHTTPServer()
	listener, err := net.Listen("tcp", *addr)
	if err != nil {
		log.Fatal(err)
	}
	fmt.Println("WiFi Test All-in-One • Trusted networks only. Press Ctrl+C to stop.")
	printURLs(listener.Addr().(*net.TCPAddr))
	log.Fatal(srv.Serve(listener))
}

func printURLs(addr *net.TCPAddr) {
	if !addr.IP.IsUnspecified() {
		fmt.Printf("http://%s/\n", addr)
		return
	}
	v4Only := addr.IP.To4() != nil
	addrs, err := net.InterfaceAddrs()
	if err != nil {
		log.Printf("Cannot list LAN addresses: %v", err)
	}
	for _, a := range addrs {
		ip, ok := a.(*net.IPNet)
		if !ok || !ip.IP.IsGlobalUnicast() || (v4Only && ip.IP.To4() == nil) {
			continue
		}
		fmt.Printf("http://%s/\n", &net.TCPAddr{IP: ip.IP, Port: addr.Port})
	}
	fmt.Printf("Local: http://localhost:%d/\n", addr.Port)
}
