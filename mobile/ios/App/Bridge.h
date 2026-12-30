#ifndef WIFI_TEST_BRIDGE_H
#define WIFI_TEST_BRIDGE_H

char *WiFiStart(const char *privateDirectory, const char *ipv4CIDRs);
void WiFiFree(char *value);
void WiFiCancel(void);
void WiFiStop(void);

#endif
