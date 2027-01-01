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

    private static final Pattern CONNECTION = Pattern.compile(
        "wifitest://connect\\?host=([0-9]{1,3}(?:\\.[0-9]{1,3}){3})&port=([1-9][0-9]{3,4})");

    // The desktop creates only canonical numeric links. No URL or untrusted
    // JavaScript text is ever forwarded to the dashboard.
    static String connectionScript(String raw) {
        if (raw == null || raw.length() > 64) return null;
        var match = CONNECTION.matcher(raw);
        if (!match.matches()) return null;
        int port = Integer.parseInt(match.group(2));
        if (port < 1024 || port > 65535) return null;
        String address = match.group(1);
        for (String part : address.split("\\.")) {
            if ((part.length() > 1 && part.startsWith("0")) || Integer.parseInt(part) > 255) return null;
        }
        int first = Integer.parseInt(address.substring(0, address.indexOf('.')));
        if (first == 0 || first >= 224 || first == 127 || address.startsWith("169.254.")) return null;
        return "typeof window.wifiTestConnect === 'function' && window.wifiTestConnect({address:'" +
            address + "',port:" + port + "}) === true";
    }

    static byte[] payload(String name, String text) {
        if (name == null || name.length() > 96 || !FILE.matcher(name).matches()
            || text == null || text.isEmpty() || text.length() > MAX_BYTES) return null;
        byte[] bytes = text.getBytes(StandardCharsets.UTF_8);
        return bytes.length <= MAX_BYTES ? bytes : null;
    }
}
