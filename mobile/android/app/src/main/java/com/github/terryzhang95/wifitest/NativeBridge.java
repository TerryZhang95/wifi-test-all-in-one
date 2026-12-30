package com.github.terryzhang95.wifitest;

final class NativeBridge {
    static { System.loadLibrary("wifitest"); }

    private NativeBridge() {}
    static native String start(String privateDirectory, String ipv4CIDRs);
    static native void cancel();
    static native void stop();
}
