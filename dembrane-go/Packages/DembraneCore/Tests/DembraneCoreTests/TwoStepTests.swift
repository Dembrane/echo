import XCTest
@testable import DembraneCore

final class TwoStepTests: XCTestCase {
    override func tearDown() {
        MockURLProtocol.handler = nil
        super.tearDown()
    }

    func testOnlyOrganisationsThatStayClosedAreReported() async throws {
        let seen = Seen()
        MockURLProtocol.handler = { req in
            seen.url = req.url
            let json = #"""
                {"account_set_up":false,"orgs":[
                  {"org_id":"o1","name":"Harbour","state":"setup","skips_left":2},
                  {"org_id":"o2","name":"Quay","state":"met"},
                  {"org_id":"o3","name":"Dock","state":"code"},
                  {"org_id":"o4","name":"Mill","state":"skipped"}]}
                """#
            return (HTTPURLResponse(url: req.url!, statusCode: 200, httpVersion: nil, headerFields: [:])!,
                    Data(json.utf8))
        }
        let api = LiveAPIClient(env: .staging, session: MockURLProtocol.makeSession(),
                                tokenProvider: { "raw" })

        let held = try await api.twoStep().held

        XCTAssertEqual(held.map(\.name), ["Harbour", "Dock"])
        XCTAssertEqual(held.map(\.needsSetUp), [true, false])
        XCTAssertEqual(seen.url?.path, "/api/v2/me/two-step")
    }

    private final class Seen: @unchecked Sendable {
        private let lock = NSLock()
        private var stored: URL?
        var url: URL? {
            get { lock.withLock { stored } }
            set { lock.withLock { stored = newValue } }
        }
    }
}
