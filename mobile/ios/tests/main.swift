import Foundation

let address = "http://127.0.0.1:52021/native#session=ABCDEFGHIJKLMNOPQRSTUVWXYZ"
let policy = DashboardPolicy(address)!
precondition(policy.allows(URL(string: address)))
precondition(!policy.allows(URL(string: address + "A")))
precondition(policy.allows(URL(string: "http://127.0.0.1:52021/native")))
for bad in ["http://127.0.0.1:52021@localhost/native", "https://127.0.0.1:52021/native",
            "http://127.0.0.1:52021/native?next=bad", "http://127.0.0.1:52021/api/native/info",
            "http://127.0.0.1:0/native", "file:///native", "http://127.0.0.1:70000/native"] {
    precondition(!policy.allows(URL(string: bad)))
    precondition(DashboardPolicy(bad + "#session=ABCDEFGHIJKLMNOPQRSTUVWXYZ") == nil)
}
precondition(DashboardPolicy("http://127.0.0.1:52021/native") == nil)
let name = "WiFi-Test-20261230-155430"
for ext in [".csv", ".json", "-2.json"] {
    precondition(DashboardPolicy.payload(name: name + ext, content: "测速") == Data("测速".utf8))
}
for bad in ["../" + name + ".json", name + ".json\n", name + ".html", "x.csv"] {
    precondition(DashboardPolicy.payload(name: bad, content: "x") == nil)
}
precondition(DashboardPolicy.payload(name: name + ".csv", content: String(repeating: "测", count: 350000)) == nil)
_ = localLinks()
print("iOS dashboard policy and interface enumeration passed")
let link = "wifitest://connect?host=192.168.2.7&port=5201"
let target = ConnectionLink(link)!
precondition(target.address == "192.168.2.7" && target.port == 5201)
precondition(target.script.contains("address:'192.168.2.7',port:5201"))
for port in [1024, 65535] {
    precondition(ConnectionLink("wifitest://connect?host=10.0.2.2&port=\(port)")?.port == port)
}
for bad in ["http://connect?host=10.0.2.2&port=5201", link + "&port=5202",
            link + "&start=true", link + "#extra", link + "\n", link + "'", link + "&host=10.0.2.2",
            "wifitest://connect?host=10.0.2.2&port=1023", "wifitest://connect?host=10.0.2.2&port=65536",
            "wifitest://connect?host=10.0.2.2&port=05201", "wifitest://start?host=10.0.2.2&port=5201",
            "wifitest://connect?host=169.254.1.4&port=5201", "wifitest://connect?host=224.1.2.3&port=5201",
            "wifitest://connect?host=127.0.0.1&port=5201", "wifitest://connect?host=10.0.2.999&port=5201",
            "wifitest://connect?host=010.0.2.2&port=5201", "wifitest://connect?host=abc&port=5201"] {
    precondition(ConnectionLink(bad) == nil)
}
let media = mediaByName([("test0", .wifi), ("test1", .wiredEthernet), ("test2", .wifi), ("test2", .wiredEthernet)])
precondition(media["test0"] == "Wi-Fi" && media["test1"] == "Ethernet" && media["test2"] == "LAN")
print("iOS URL and address-specific media checks passed")
