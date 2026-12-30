enum { WIFI = 1, ETHERNET = 2 };
typedef struct {
    int rssi, noise, channel, band, width, phy;
    double rate;
} Radio;
int interfaceKind(const char *device);
Radio readRadio(const char *device);
