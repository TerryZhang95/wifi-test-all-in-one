#pragma once
char *WiFiStart(const char *privateDirectory, const char *ipv4CIDRs);
void WiFiFree(char *value);
void WiFiCancel(void);
void WiFiStop(void);
