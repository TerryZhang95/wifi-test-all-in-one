#include <stdint.h>
#include <dns_sd.h>

enum { MAX_PEERS = 64 };
typedef struct Bonjour Bonjour;
typedef struct {
    char name[64];
    uint32_t index;
    uint8_t ip[4];
    uint16_t port;
} Entry;

Bonjour *startBonjour(uint32_t index, const char *name, const uint8_t *ip, uint16_t port, int *error);
int readBonjour(Bonjour *s, Entry *out);
void stopBonjour(Bonjour *s);
