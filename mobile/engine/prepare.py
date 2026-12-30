"""Adapt the verified iPerf3 release in a disposable source directory."""
from pathlib import Path
import re


def edit(name, old, new, count=1):
    path = Path("src", name)
    s = path.read_text()
    if s.count(old) != count:
        raise SystemExit(f"unexpected source in {name}: {old}")
    path.write_text(s.replace(old, new))


def section(name, start, stop, new):
    s = Path("src", name).read_text()
    a = s.index(start)
    edit(name, s[a:s.index(stop, a)], new)


# Client-only archive. Bionic's upstream pthread_cancel shim installs a
# process-wide signal handler, which cannot be shared with the app runtime.
for file in ["iperf_server_api.c", "iperf_pthread.c"]:
    Path("src", file).write_text("/* unused by the mobile client */\n")
client = "iperf_client_api.c"
section(client, "    /* Allow this thread to be cancelled", "    while (! (test->done)", "")
edit(client, "rc = pthread_cancel(sp->thr);",
     "rc = (shutdown(sp->socket, SHUT_RDWR), 0);", 3)
# Keep the descriptor valid until all workers have joined.
edit(client, "close(sp->socket);", "shutdown(sp->socket, SHUT_RDWR);")
for spaces in (7, 8):
    edit("iperf.h", "int" + " " * spaces + "done;", "_Atomic int done;")

# No CLI, app-wide exit calls or temporary files in the sandbox.
api = "iperf_api.c"
section(api, "/*\n * iperf_parse_hostname", "/*\n * Open the file specified by test->logfile", "")
section(api, "void\niperf_catch_sigend(", "int\niperf_json_start(", "")
section("iperf_error.c", "/* Do a printf to stderr or log file as appropriate, then exit(0).",
        "int i_errno = 0;", "")
section("iperf_util.c", "    FILE *frandom;", "    return 0;\n}",
        "    arc4random_buf(out, outsize);\n")
section(api, "    char template[1024];", "    sp = (struct iperf_stream *) malloc", "")
section(api, "    sp->buffer_fd = mkstemp(template);", "    size = test->settings->blksize;",
        "    sp->buffer_fd = -1;\n")
section(api, "    if (ftruncate(sp->buffer_fd, size)", "    if (sp->buffer == MAP_FAILED)",
        "    sp->buffer = mmap(NULL, size, PROT_READ|PROT_WRITE, MAP_PRIVATE|MAP_ANON, -1, 0);\n")
edit(api, "    close(sp->buffer_fd);\nerr_exit_free_result:", "")
# Intercept only library descriptors, including control sockets during connect.
for name in ("net.c", client, api, "iperf_tcp.c", "iperf_udp.c"):
    path = Path("src", name)
    s = re.sub(r"\b(socket|close)\(", r"wifi_\1(", path.read_text())
    path.write_text("int wifi_socket(int, int, int);\nint wifi_close(int);\n" + s)
edit("net.c", "r = write(fd, buf, nleft);", "r = send(fd, buf, nleft, MSG_NOSIGNAL);")
