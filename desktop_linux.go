//go:build desktop && linux && !android

package main

import (
	"context"
	"errors"
	"flag"
	"fmt"
	"io"
	"io/fs"
	"net"
	"net/http"
	"os"
	"os/exec"
	"os/signal"
	"path/filepath"
	"strings"
	"syscall"
	"time"

	"github.com/TerryZhang95/wifi-test-all-in-one/internal/control"
	"github.com/TerryZhang95/wifi-test-all-in-one/internal/iperf"
	"github.com/TerryZhang95/wifi-test-all-in-one/internal/version"
)

func runWindow() {
	exe, err := os.Executable()
	if err == nil {
		err = runLinux(filepath.Dir(exe), os.Args[1:])
	}
	if err != nil && !errors.Is(err, flag.ErrHelp) {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
}

func runLinux(dir string, args []string) error {
	if len(args) == 0 {
		launcher := filepath.Join(dir, "launcher.py")
		python, err := exec.LookPath("python3")
		info, statErr := os.Lstat(launcher)
		if err != nil || statErr != nil || !info.Mode().IsRegular() {
			return errors.New("Launcher unavailable. Use --native-control or --quick. / 启动器不可用，请使用 --native-control 或 --quick。")
		}
		return syscall.Exec(python, []string{python, "-I", launcher}, os.Environ())
	}
	flags := flag.NewFlagSet("wifi-test", flag.ContinueOnError)
	native := flags.Bool("native-control", false, "Local iPerf3 dashboard / 本机 iPerf3 面板")
	quick := flags.Bool("quick", false, "Local browser quick test / 本机浏览器快测")
	share := flags.Bool("share", false, "Share quick test on a trusted LAN / 在可信局域网共享快测")
	parent := flags.Bool("parent-stdin", false, "Stop on stdin EOF / 标准输入关闭时停止")
	showVersion := flags.Bool("version", false, "Print version / 显示版本")
	revision := flags.Bool("revision", false, "Print Git revision / 显示 Git 提交号")
	if err := flags.Parse(args); err != nil {
		return err
	}
	root, err := fs.Sub(assets, "web/dist")
	if err != nil {
		return err
	}
	if flags.NArg() == 0 && flags.NFlag() == 1 && (*showVersion || *revision) {
		build := version.Read(root)
		if *showVersion {
			fmt.Println(build.Version)
		} else {
			fmt.Println(build.Revision)
		}
		return nil
	}
	if flags.NArg() != 0 || *native == *quick || (*share && !*quick) || *showVersion || *revision {
		return errors.New("Usage / 用法: wifi-test [--native-control | --quick [--share]] [--parent-stdin]")
	}
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	if *parent {
		// Only a launcher owns stdin. A headless terminal command may have
		// stdin redirected from /dev/null and must keep running.
		go func() {
			io.Copy(io.Discard, os.Stdin)
			stop()
		}()
	}
	var srv *http.Server
	var ln net.Listener
	page := localURL
	if *native {
		path := filepath.Join(dir, "iperf3")
		v := bundledVersion(ctx, path)
		if ctx.Err() != nil {
			return nil
		}
		if v == "" {
			return errors.New("Bundled iPerf3 unavailable. Reinstall WiFi Test or use --quick. / 内置 iPerf3 不可用，请重新安装或使用 --quick。")
		}
		ln, err = net.Listen("tcp4", "127.0.0.1:17865")
		if err != nil {
			ln, err = net.Listen("tcp4", "127.0.0.1:0")
		}
		if err != nil {
			return err
		}
		var closeEngine func()
		srv, closeEngine = control.New(ln.Addr().String(), root, iperf.New(path), v)
		defer closeEngine()
		page = "http://" + ln.Addr().String() + "/native"
	} else {
		address := "127.0.0.1:8080"
		if *share {
			address = ":8080"
		}
		ln, err = net.Listen("tcp4", address)
		if err != nil {
			return fmt.Errorf("Port 8080 is unavailable. / 端口 8080 不可用。 %w", err)
		}
		srv = newHTTPServer()
	}
	defer srv.Close()
	done := make(chan error, 1)
	go func() { done <- srv.Serve(ln) }()
	// The launcher consumes the first line as a readiness notification.
	fmt.Println(page)
	if *share {
		if urls := addresses(); strings.HasPrefix(urls, "http://") {
			fmt.Println(urls)
		}
	}
	select {
	case <-ctx.Done():
		return nil
	case err := <-done:
		return err
	}
}

func bundledVersion(parent context.Context, path string) string {
	info, err := os.Lstat(path)
	if err != nil || !info.Mode().IsRegular() || info.Mode()&0111 == 0 {
		return ""
	}
	ctx, cancel := context.WithTimeout(parent, 3*time.Second)
	defer cancel()
	out, err := exec.CommandContext(ctx, path, "--version").Output()
	fields := strings.Fields(string(out))
	if err != nil || len(fields) < 2 || fields[0] != "iperf" || fields[1] != "3.22.2" {
		return ""
	}
	return fields[1]
}
