//go:build cgo && !ios

#import <CoreWLAN/CoreWLAN.h>
#import <SystemConfiguration/SystemConfiguration.h>
#import "radio.h"

// BSD en* names are used by both wired adapters and Wi-Fi.
int interfaceKind(const char *device) {
    @autoreleasepool {
        NSString *name = [NSString stringWithUTF8String:device];
        CFArrayRef interfaces = SCNetworkInterfaceCopyAll();
        if (!interfaces) return 0;
        int kind = 0;
        for (id item in (NSArray *)interfaces) {
            SCNetworkInterfaceRef iface = (SCNetworkInterfaceRef)item;
            if (![name isEqualToString:(NSString *)SCNetworkInterfaceGetBSDName(iface)]) continue;
            CFStringRef type = SCNetworkInterfaceGetInterfaceType(iface);
            if (type && CFEqual(type, kSCNetworkInterfaceTypeIEEE80211)) kind = WIFI;
            if (type && CFEqual(type, kSCNetworkInterfaceTypeEthernet)) kind = ETHERNET;
            break;
        }
        CFRelease(interfaces);
        return kind;
    }
}

Radio readRadio(const char *device) {
    @autoreleasepool {
        CWWiFiClient *client = [CWWiFiClient sharedWiFiClient];
        CWInterface *iface = *device ? [client interfaceWithName:[NSString stringWithUTF8String:device]] : client.interface;
        if (!iface.powerOn) return (Radio){0};
        CWChannel *channel = iface.wlanChannel;
        return (Radio){(int)iface.rssiValue, (int)iface.noiseMeasurement, (int)channel.channelNumber,
                       (int)channel.channelBand, (int)channel.channelWidth, (int)iface.activePHYMode, iface.transmitRate};
    }
}
