#ifndef WIFI_TEST_MOBILE_IPERF_H
#define WIFI_TEST_MOBILE_IPERF_H

#include <stdint.h>

void wifi_iperf_begin(uintptr_t handle);
int wifi_iperf_run(const char *address, int port, int reverse, int seconds,
                   int omit, int streams, int mbps, int payload);
void wifi_iperf_cancel(void);

#endif
