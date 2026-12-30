import Foundation

struct DashboardPolicy {
    let url: URL
    let port: Int

    init?(_ address: String) {
        guard let url = URL(string: address), let port = url.port, (1...65535).contains(port),
              let fragment = url.fragment,
              fragment.range(of: #"\Asession=[A-Z2-7]{26,64}\z"#, options: .regularExpression) != nil,
              address == "http://127.0.0.1:\(port)/native#\(fragment)" else { return nil }
        self.url = url
        self.port = port
    }

    func allows(_ candidate: URL?) -> Bool {
        guard let address = candidate?.absoluteString else { return false }
        let root = "http://127.0.0.1:\(port)/native"
        return address == root || address == url.absoluteString
    }

    static func payload(name: String, content: String) -> Data? {
        let limit = 1024 * 1024
        guard name.utf8.count <= 96,
              name.range(of: #"\AWiFi-Test-[0-9]{8}-[0-9]{6}(-[0-9]+)?\.(json|csv)\z"#,
                         options: .regularExpression) != nil,
              (1...limit).contains(content.utf8.count) else { return nil }
        return Data(content.utf8)
    }
}
