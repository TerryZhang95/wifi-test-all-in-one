// Linked into the private static archive, never into the desktop CLI.
#include <errno.h>
#include <stdlib.h>
#include <stdio.h>
#include <netinet/in.h>
#include <unistd.h>
#include "iperf.h"
#include "iperf_api.h"
#include "mobile_iperf.h"

extern void wifiIperfEvent(uintptr_t, char *);

// The Go caller serializes sessions (including outstanding cancellation)
// because libiperf's timer list and i_errno are process globals.
static uintptr_t callback;
static pthread_mutex_t guard = PTHREAD_MUTEX_INITIALIZER;
static int cancelled;
static int control;
static unsigned char sockets[FD_SETSIZE];

void wifi_iperf_begin(uintptr_t handle) {
    callback = handle;
    cancelled = 0;
    control = -1;
}

static void report(struct iperf_test *test, char *line) {
    pthread_mutex_lock(&guard);
    control = test->ctrl_sck;
    pthread_mutex_unlock(&guard);
    wifiIperfEvent(callback, line);
}

// Track the entire socket lifetime, including connect and handshake. Never
// close from the cancelling thread: the app could reuse a descriptor while
// libiperf's worker still has a reference to it.
int wifi_socket(int domain, int type, int protocol) {
    int fd = socket(domain, type, protocol);
    if (fd < 0) return -1;
    pthread_mutex_lock(&guard);
    if (cancelled || fd >= FD_SETSIZE) {
        close(fd);
        errno = cancelled ? ECANCELED : EMFILE;
        fd = -1;
    } else {
        sockets[fd] = 1;
    }
    pthread_mutex_unlock(&guard);
    return fd;
}

int wifi_close(int fd) {
    pthread_mutex_lock(&guard);
    if (fd == control) control = -1;
    if (fd >= 0 && fd < FD_SETSIZE) sockets[fd] = 0;
    int rc = close(fd);
    pthread_mutex_unlock(&guard);
    return rc;
}

void wifi_iperf_cancel(void) {
    pthread_mutex_lock(&guard);
    cancelled = 1;
    // Let a persistent peer finish this test cleanly before it sees EOF.
    if (control >= 0 && control < FD_SETSIZE && sockets[control]) {
        const signed char state = CLIENT_TERMINATE;
        send(control, &state, 1, MSG_NOSIGNAL | MSG_DONTWAIT);
    }
    for (int fd = 0; fd < FD_SETSIZE; ++fd)
        if (sockets[fd]) shutdown(fd, SHUT_RDWR);
    pthread_mutex_unlock(&guard);
}

int wifi_iperf_run(const char *address, int port, int reverse, int seconds,
                   int omit, int streams, int mbps, int payload) {
    int rc = -1;
    i_errno = 0;
    struct iperf_test *t = iperf_new_test();
    if (!t) return -1;
    if (iperf_defaults(t) < 0) goto cleanup;
    iperf_set_test_role(t, 'c');
    t->settings->domain = AF_INET;
    iperf_set_test_server_hostname(t, address);
    if (!t->server_hostname) goto cleanup;
    iperf_set_test_server_port(t, port);
    iperf_set_test_connect_timeout(t, 3000);
    iperf_set_test_duration(t, seconds);
    iperf_set_test_omit(t, omit);
    iperf_set_test_num_streams(t, streams);
    iperf_set_test_reporter_interval(t, 1);
    iperf_set_test_stats_interval(t, 1);
    if (mbps) {
        if (set_protocol(t, Pudp) < 0) goto cleanup;
        iperf_set_test_blksize(t, payload);
        iperf_set_test_rate(t, (uint64_t)mbps * 1000000);
    }
    iperf_set_test_reverse(t, reverse);
    iperf_set_test_json_output(t, 1);
    iperf_set_test_json_stream(t, 1);
    iperf_set_test_json_callback(t, report);
    rc = iperf_run_client(t);
cleanup:
    if (t->json_top) cJSON_Delete(t->json_top);
    iperf_free_test(t);
    tmr_destroy();
    pthread_mutex_lock(&guard);
    for (int fd = 0; fd < FD_SETSIZE; ++fd) {
        if (sockets[fd]) close(fd);
        sockets[fd] = 0;
    }
    pthread_mutex_unlock(&guard);
    return rc;
}
