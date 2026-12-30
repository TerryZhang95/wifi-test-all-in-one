package com.github.terryzhang95.wifitest;

import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.util.regex.Pattern;

/** Inputs accepted from the embedded host and the two supported download buttons. */
final class DashboardPolicy {
    private static final Pattern FILE = Pattern.compile(
        "WiFi-Test-[0-9]{8}-[0-9]{6}(-[0-9]+)?\\.(json|csv)");
    private static final int MAX_BYTES = 1024 * 1024;
    private final String origin;
    private final String page;

    DashboardPolicy(String url) {
        if (url == null) throw new IllegalArgumentException("Missing dashboard URL");
        page = url;
        URI uri = URI.create(url);
        int port = uri.getPort();
        origin = "http://127.0.0.1:" + port;
        String token = uri.getRawFragment();
        if (port < 1 || port > 65535 || token == null || !token.matches("session=[A-Z2-7]{26,64}")
            || !url.equals(origin + "/native#" + token)) {
            throw new IllegalArgumentException("Invalid dashboard URL");
        }
    }

    boolean allows(String url, boolean mainFrame) {
        if (url == null || !url.startsWith(origin + "/")) return false;
        String path = url.substring(origin.length());
        if (mainFrame) return path.equals("/native") || url.equals(page);
        return path.startsWith("/assets/") || path.startsWith("/api/native/");
    }

    static byte[] payload(String name, String text) {
        if (name == null || name.length() > 96 || !FILE.matcher(name).matches()
            || text == null || text.isEmpty() || text.length() > MAX_BYTES) return null;
        byte[] bytes = text.getBytes(StandardCharsets.UTF_8);
        return bytes.length <= MAX_BYTES ? bytes : null;
    }
}
