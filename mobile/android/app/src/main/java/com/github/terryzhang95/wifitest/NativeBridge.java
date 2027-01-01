package com.github.terryzhang95.wifitest;

final class NativeBridge {
    static { System.loadLibrary("wifitest"); }

    private NativeBridge() {}
    static native String start(String privateDirectory, String ipv4CIDRs);
    static native String radioTarget(String endpoint);
    static native void observeRadio(String endpoint, String target, int rssi, int frequency, int tx, int rx);
    static native void cancel();
    static native void stop();
}
