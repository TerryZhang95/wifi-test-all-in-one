package com.github.terryzhang95.wifitest;

import java.nio.charset.StandardCharsets;
import java.util.Arrays;

public final class DashboardPolicyTest {
    private static void check(boolean condition) {
        if (!condition) throw new AssertionError();
    }

    public static void main(String[] args) {
        String origin = "http://127.0.0.1:52021";
        String url = origin + "/native#session=ABCDEFGHIJKLMNOPQRSTUVWXYZ";
        var policy = new DashboardPolicy(url);
        check(policy.allows(url, true));
        check(!policy.allows(url + "A", true));
        check(policy.allows(origin + "/native", true));
        check(policy.allows(origin + "/assets/native-abc.js", false));
        check(policy.allows(origin + "/api/native/info", false));
        check(!policy.allows(origin + "/api/native/info", true));
        check(!policy.allows(origin + "/native", false));
        check(!policy.allows("http://127.0.0.1:52022/assets/app.js", false));
        for (String other : new String[] { null, origin + "/native", "file:///native",
                "http://127.0.0.1:52021@localhost/native#session=ABCDEFGHIJKLMNOPQRSTUVWXYZ",
                "https://127.0.0.1:52021/native#session=ABCDEFGHIJKLMNOPQRSTUVWXYZ", origin + "/native?p=1#session=ABCDEFGHIJKLMNOPQRSTUVWXYZ",
                "http://127.0.0.1:70000/native#session=ABCDEFGHIJKLMNOPQRSTUVWXYZ", origin + "/native#session=" }) {
            try {
                new DashboardPolicy(other);
                throw new AssertionError();
            } catch (IllegalArgumentException expected) { }
        }
        var name = "WiFi-Test-20261230-155430";
        for (String ext : new String[] {".csv", ".json", "-2.json"}) {
            check(Arrays.equals(DashboardPolicy.payload(name + ext, "测速"), "测速".getBytes(StandardCharsets.UTF_8)));
        }
        for (String bad : new String[] {"../" + name + ".json", name + ".json\n", name + ".html", "x.csv"}) {
            check(DashboardPolicy.payload(bad, "x") == null);
        }
        check(DashboardPolicy.payload(name + ".csv", "测".repeat(350000)) == null);
        check(DashboardPolicy.payload(name + ".json", "x".repeat(1024 * 1024)).length == 1024 * 1024);
        String link = "wifitest://connect?host=192.168.2.7&port=5201";
        check(DashboardPolicy.connectionScript(link).contains("address:'192.168.2.7',port:5201"));
        for (int port : new int[] { 1024, 65535 }) {
            check(DashboardPolicy.connectionScript("wifitest://connect?host=10.0.2.2&port=" + port) != null);
        }
        for (String bad : new String[] { null, "http://connect?host=10.0.2.2&port=5201", link + "&port=5202",
                link + "&start=true", link + "#extra", link + "\n", link + "'", link + "&host=10.0.2.2",
                "wifitest://connect?host=10.0.2.2&port=1023", "wifitest://connect?host=10.0.2.2&port=65536",
                "wifitest://connect?host=10.0.2.2&port=05201", "wifitest://start?host=10.0.2.2&port=5201",
                "wifitest://connect?host=127.0.0.1&port=5201", "wifitest://connect?host=10.0.2.999&port=5201",
                "wifitest://connect?host=010.0.2.2&port=5201", "wifitest://connect?host=abc&port=5201",
                "wifitest://connect?host=169.254.1.4&port=5201", "wifitest://connect?host=224.1.2.3&port=5201" }) {
            check(DashboardPolicy.connectionScript(bad) == null);
        }
        System.out.println("Android dashboard policy passed");
    }
}
