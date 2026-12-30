//go:build cgo && !ios

#include <arpa/inet.h>
#include <dispatch/dispatch.h>
#include <stdlib.h>
#include <string.h>
#include "bonjour.h"

// All operations, callbacks, copies and teardown run on a private serial queue.
// A single shared DNS-SD connection bounds socket usage regardless of peer count.
static const char *service = "_wifitest._tcp";
typedef struct {
    DNSServiceRef resolve;
    Entry entry;
} Slot;

struct Bonjour {
    dispatch_queue_t queue;
    DNSServiceRef connection;
    int error;
    Slot slots[MAX_PEERS];
};

static void resolved(DNSServiceRef ref, DNSServiceFlags flags, uint32_t index,
                     DNSServiceErrorType error, const char *full, const char *host,
                     uint16_t port, uint16_t size, const unsigned char *txt, void *ctx) {
    Slot *slot = ctx;
    if (!error) {
        uint8_t len = 0;
        const char *version = TXTRecordGetValuePtr(size, txt, "v", &len);
        if (version && len == 1 && *version == '1') {
            const void *ip = TXTRecordGetValuePtr(size, txt, "ip", &len);
            if (ip && len == 4) {
                memcpy(slot->entry.ip, ip, 4);
                slot->entry.port = ntohs(port);
            }
        }
    }
    DNSServiceRefDeallocate(ref);
    slot->resolve = NULL;
}

static void found(DNSServiceRef ref, DNSServiceFlags flags, uint32_t index,
                  DNSServiceErrorType error, const char *name, const char *type,
                  const char *domain, void *ctx) {
    Bonjour *s = ctx;
    if (error) { s->error = error; return; }
    if (!*name || strlen(name) >= sizeof(s->slots[0].entry.name)) return;
    Slot *slot = NULL;
    for (int i = 0; i < MAX_PEERS; ++i) {
        Slot *item = &s->slots[i];
        if (!item->entry.name[0]) slot = item;
        if (item->entry.index == index && !strcmp(item->entry.name, name)) {
            if (item->resolve) DNSServiceRefDeallocate(item->resolve);
            memset(item, 0, sizeof(*item));
            slot = item;
            break;
        }
    }
    if (!slot || !(flags & kDNSServiceFlagsAdd)) return;
    slot->entry.index = index;
    strlcpy(slot->entry.name, name, sizeof(slot->entry.name));
    slot->resolve = s->connection;
    error = DNSServiceResolve(&slot->resolve, kDNSServiceFlagsShareConnection,
                              index, name, type, domain, resolved, slot);
    if (error) memset(slot, 0, sizeof(*slot));
}

static void registered(DNSServiceRef ref, DNSServiceFlags flags, DNSServiceErrorType error,
                       const char *name, const char *type, const char *domain, void *ctx) {
    if (error) ((Bonjour *)ctx)->error = error;
}

Bonjour *startBonjour(uint32_t index, const char *name, const uint8_t *ip, uint16_t port, int *error) {
    Bonjour *s = calloc(1, sizeof(*s));
    if (!s) { *error = kDNSServiceErr_NoMemory; return NULL; }
    s->queue = dispatch_queue_create("com.github.terryzhang95.wifitest.discovery", DISPATCH_QUEUE_SERIAL);
    dispatch_sync(s->queue, ^{
        *error = DNSServiceCreateConnection(&s->connection);
        if (*error) return;
        DNSServiceRef op = s->connection;
        if (port) {
            // Bind the advertised endpoint to the selected IPv4 address even
            // when the Mac's host name resolves to several other interfaces.
            uint8_t txt[] = {3,'v','=','1',7,'i','p','=',ip[0],ip[1],ip[2],ip[3]};
            *error = DNSServiceRegister(&op, kDNSServiceFlagsShareConnection, index, name,
                                        service, "local.", NULL, htons(port), sizeof(txt), txt, registered, s);
        } else {
            *error = DNSServiceBrowse(&op, kDNSServiceFlagsShareConnection, index,
                                      service, "local.", found, s);
        }
        if (!*error) *error = DNSServiceSetDispatchQueue(s->connection, s->queue);
    });
    if (*error) { stopBonjour(s); return NULL; }
    return s;
}

int readBonjour(Bonjour *s, Entry *out) {
    __block int error;
    dispatch_sync(s->queue, ^{
        error = s->error;
        if (out) {
            for (int i = 0; i < MAX_PEERS; ++i) out[i] = s->slots[i].entry;
        }
    });
    return error;
}

void stopBonjour(Bonjour *s) {
    dispatch_sync(s->queue, ^{
        // Deallocating the parent also invalidates all subordinate operations.
        if (s->connection) DNSServiceRefDeallocate(s->connection);
    });
    dispatch_release(s->queue);
    free(s);
}
