import Foundation
import Darwin

// en* covers the built-in Wi-Fi link and attached Ethernet adapters.
// Never grant a prefix based on cellular (pdp_ip*) or a tunnel (utun*).
func localLinks() -> String {
    var first: UnsafeMutablePointer<ifaddrs>?
    guard getifaddrs(&first) == 0, let head = first else { return "" }
    defer { freeifaddrs(head) }
    var cidrs = Set<String>()
    for item in sequence(first: head, next: { $0.pointee.ifa_next }) {
        let link = item.pointee
        let flags = Int32(link.ifa_flags)
        guard flags & IFF_UP != 0, flags & IFF_RUNNING != 0, flags & IFF_LOOPBACK == 0,
              String(cString: link.ifa_name).hasPrefix("en"),
              let address = link.ifa_addr, address.pointee.sa_family == UInt8(AF_INET),
              let mask = link.ifa_netmask else { continue }
        let bits = mask.withMemoryRebound(to: sockaddr_in.self, capacity: 1) {
            $0.pointee.sin_addr.s_addr.nonzeroBitCount
        }
        var host = [CChar](repeating: 0, count: Int(NI_MAXHOST))
        if getnameinfo(address, socklen_t(address.pointee.sa_len), &host, socklen_t(host.count),
                       nil, 0, NI_NUMERICHOST) == 0 {
            let ip = String(decoding: host.prefix { $0 != 0 }.map { UInt8(bitPattern: $0) }, as: UTF8.self)
            cidrs.insert("\(ip)/\(bits)")
        }
    }
    return cidrs.sorted().joined(separator: ",")
}
