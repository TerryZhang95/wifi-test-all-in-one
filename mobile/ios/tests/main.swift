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
