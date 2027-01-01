package com.github.terryzhang95.wifitest;

import android.content.Context;
import android.net.ConnectivityManager;
import android.net.Network;
import android.net.NetworkCapabilities;
import android.net.wifi.WifiInfo;
import android.net.wifi.WifiManager;
import android.os.Build;
import java.net.Inet4Address;
import java.util.ArrayList;
import java.util.Collections;

final class LocalLinks {
    private LocalLinks() {}

    static final class Link {
        final String address;
        final int prefix;
        final String medium;
        final NetworkCapabilities capabilities;

        Link(Inet4Address ip, int bits, NetworkCapabilities caps) {
            address = ip.getHostAddress();
            prefix = bits;
            capabilities = caps;
            boolean wifi = caps.hasTransport(NetworkCapabilities.TRANSPORT_WIFI);
            boolean ethernet = caps.hasTransport(NetworkCapabilities.TRANSPORT_ETHERNET);
            medium = wifi == ethernet ? "LAN" : wifi ? "Wi-Fi" : "Ethernet";
        }
    }

    @SuppressWarnings("deprecation") // Include local-only Wi-Fi even if cellular is the default.
    private static ArrayList<Link> enumerate(ConnectivityManager networks) {
        var result = new ArrayList<Link>();
        for (Network network : networks.getAllNetworks()) {
            var caps = networks.getNetworkCapabilities(network);
            var props = networks.getLinkProperties(network);
            if (caps == null || props == null || !caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_NOT_VPN) ||
                !(caps.hasTransport(NetworkCapabilities.TRANSPORT_WIFI) ||
                  caps.hasTransport(NetworkCapabilities.TRANSPORT_ETHERNET))) continue;
            for (var link : props.getLinkAddresses()) {
                if (link.getAddress() instanceof Inet4Address && !link.getAddress().isLoopbackAddress()) {
                    result.add(new Link((Inet4Address)link.getAddress(), link.getPrefixLength(), caps));
                }
            }
        }
        return result;
    }

    static String prefixes(ConnectivityManager networks) {
        var cidrs = new ArrayList<String>();
        boolean emulator = Build.HARDWARE.equals("ranchu") || Build.HARDWARE.equals("goldfish") ||
            Build.PRODUCT.startsWith("sdk_") || Build.FINGERPRINT.startsWith("generic/");
        for (Link link : enumerate(networks)) {
            cidrs.add(link.address + "/" + link.prefix + "|" + link.medium + (emulator ? "|emulator" : ""));
        }
        // Leave duplicate addresses in the list. They are ambiguous to the engine.
        Collections.sort(cidrs);
        return String.join(",", cidrs);
    }

    @SuppressWarnings("deprecation")
    private static WifiInfo wifi(Context app, ConnectivityManager networks, String source) {
        Link match = null;
        for (Link link : enumerate(networks)) {
            if (!link.address.equals(source)) continue;
            if (match != null || !link.medium.equals("Wi-Fi")) return null;
            match = link;
        }
        if (match == null) return null;
        if (Build.VERSION.SDK_INT >= 31) {
            var transport = match.capabilities.getTransportInfo();
            return transport instanceof WifiInfo ? (WifiInfo)transport : null;
        }
        // Legacy getConnectionInfo() is global. Do not assume it describes the
        // tested interface unless the OS also returns the matching IPv4 address.
        var manager = app.getSystemService(WifiManager.class);
        WifiInfo info = manager == null ? null : manager.getConnectionInfo();
        if (info == null) return null;
        int ip = info.getIpAddress();
        String reported = (ip & 255) + "." + ((ip >>> 8) & 255) + "." + ((ip >>> 16) & 255) + "." + (ip >>> 24);
        return reported.equals(source) ? info : null;
    }

    static void sample(Context app, ConnectivityManager networks, String endpoint) {
        String target = NativeBridge.radioTarget(endpoint);
        if (target == null) return;
        int rssi = 0, frequency = 0, tx = 0, rx = 0;
        try {
            WifiInfo info = wifi(app, networks, target.substring(target.indexOf(',') + 1));
            if (info != null) {
                rssi = info.getRssi();
                frequency = info.getFrequency();
                if (Build.VERSION.SDK_INT >= 29) {
                    tx = info.getTxLinkSpeedMbps();
                    rx = info.getRxLinkSpeedMbps();
                }
            }
        } catch (SecurityException | IllegalStateException unavailable) {
            // Radio readings are optional. Never fail the ongoing transfer.
        }
        NativeBridge.observeRadio(endpoint, target, rssi, frequency, tx, rx);
    }
}
