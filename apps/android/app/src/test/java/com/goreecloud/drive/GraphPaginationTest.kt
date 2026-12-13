// SPDX-License-Identifier: Apache-2.0
package com.goreecloud.drive

import java.net.URI
import java.util.concurrent.CancellationException
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

class GraphPaginationTest {
    private val space = "storage${'$'}space"
    private val origin = "https://drive.example.test"
    private val rootPath = "/graph/v1.0/drives/storage%24space/items/storage%24space/children"
    private val digest = "a".repeat(64)
    private val firstQuery = "?gc-page-size=200"
    private fun token(offset: Int, hash: String = digest) = "$firstQuery&gc-page-token=$offset.$hash"
    private fun folder(suffix: String) = """{"id":"$space!$suffix","name":"Folder","folder":{}}"""
    private fun file(suffix: String) = """{"id":"$space!$suffix","name":"File","file":{},"size":3}"""
    private fun reply(vararg records: String, next: String? = null): GraphReply {
        val body = """{"value":[${records.joinToString(",")}]""" +
            (next?.let { ""","@odata.nextLink":${JSONObject.quote(it)}""" } ?: "") + "}"
        return GraphReply(200, "application/json", body.toByteArray())
    }
    private fun spaces() = reply("""{"id":"$space","name":"Fixture","root":{"id":"$space"}}""")
    private class Fixture(vararg responses: GraphReply) : GraphTransport {
        val calls = mutableListOf<URI>()
        private val queue = ArrayDeque(responses.toList())
        override fun get(url: URI, token: String, checkActive: () -> Unit): GraphReply {
            checkActive()
            assertEquals("fixture.token", token)
            calls.add(url)
            return queue.removeFirst()
        }
    }
    private fun opened(f: Fixture) = GraphSession(origin, "fixture.token", f).also { it.listSpaces() }
    private fun failure(code: String, action: () -> Unit) =
        assertEquals(code, assertThrows(GraphFailure::class.java) { action() }.code)

    @Test fun completePagesAdmitOnlyAfterTerminalPage() {
        lateinit var s: GraphSession
        val f = Fixture(spaces(), reply(folder("a"), file("b"), next = token(2)), reply(file("c")))
        var requests = 0
        s = GraphSession(origin, "fixture.token", GraphTransport { uri, secret, guard ->
            requests++
            if (requests == 3) assertFalse(s.canDownload(space, "$space!b"))
            f.get(uri, secret, guard)
        })
        s.listSpaces()
        assertEquals(listOf("$space!a", "$space!b", "$space!c"), s.listChildren(space, space).map { it.id })
        assertTrue(s.canDownload(space, "$space!b"))
        assertTrue(s.canDownload(space, "$space!c"))
        assertEquals(listOf("$origin/graph/v1.0/me/drives", "$origin$rootPath$firstQuery",
            "$origin$rootPath${token(2)}"), f.calls.map { it.toString() })
    }

    @Test fun legacySinglePageAndEmptyRemainSupported() {
        val f = Fixture(spaces(), reply(file("z"), file("a")), reply())
        val s = opened(f)
        assertEquals(listOf("$space!z", "$space!a"), s.listChildren(space, space).map { it.id })
        assertTrue(s.listChildren(space, space).isEmpty())
    }

    @Test fun rejectsExternalChangedAndNoncanonicalLinksBeforeIo() {
        for (link in listOf("https://evil.example/$firstQuery", "$origin$rootPath${token(1)}",
            "/graph/v1.0/me/drives${token(1)}", "//evil.example${token(1)}",
            "${token(1)}&extra=1", "?gc-page-size=100&gc-page-token=1.$digest",
            "$firstQuery&gc-page-token=01.$digest", "$firstQuery&gc-page-token=1.${digest.uppercase()}",
            "${token(1)}#fragment", "${token(1)}%0a", token(2))) {
            val f = Fixture(spaces(), reply(folder("a"), next = link))
            val s = opened(f)
            failure("incomplete") { s.listChildren(space, space) }
            assertEquals(2, f.calls.size)
            failure("denied") { s.listChildren(space, "$space!a") }
        }
    }

    @Test fun rejectsCrossPageDuplicateOrderAndDigestChange() {
        for ((second, expected) in listOf(reply(file("a")) to "invalid",
            reply(file("0")) to "invalid",
            reply(file("b"), next = token(2, "b".repeat(64))) to "incomplete",
            reply() to "incomplete")) {
            val f = Fixture(spaces(), reply(file("a"), next = token(1)), second)
            val s = opened(f)
            failure(expected) { s.listChildren(space, space) }
            assertFalse(s.canDownload(space, "$space!a"))
            assertEquals(3, f.calls.size)
        }
    }

    @Test fun staleAndDeniedDoNotPublishPartialListing() {
        for ((status, code) in listOf(409 to "stale", 403 to "denied", 401 to "session")) {
            val f = Fixture(spaces(), reply(file("z")), reply(folder("a"), file("b"), next = token(2)),
                GraphReply(status, null, byteArrayOf()))
            val s = opened(f)
            s.listChildren(space, space)
            assertTrue(s.canDownload(space, "$space!z"))
            failure(code) { s.listChildren(space, space) }
            assertFalse(s.canDownload(space, "$space!z"))
            assertFalse(s.canDownload(space, "$space!b"))
            failure(if (status == 401) "session" else "denied") { s.listChildren(space, "$space!a") }
        }
    }

    @Test fun cancellationDoesNotPublishPartialListing() {
        val f = Fixture(spaces(), reply(folder("a"), next = token(1)), reply(file("b")))
        var cancelled = false
        val s = GraphSession(origin, "fixture.token", GraphTransport { uri, secret, guard ->
            f.get(uri, secret, guard).also { if (f.calls.size == 3) cancelled = true }
        })
        s.listSpaces()
        assertThrows(CancellationException::class.java) {
            s.listChildren(space, space) { if (cancelled) throw CancellationException() }
        }
        failure("denied") { s.listChildren(space, "$space!a") }
        assertFalse(s.canDownload(space, "$space!b"))
    }

    @Test fun continuationPagesBoundedAndSpacePaginationRejected() {
        val pages = (1..32).map { n -> reply(file("%03d".format(java.util.Locale.ROOT, n)), next = token(n)) }
        val f = Fixture(spaces(), *pages.toTypedArray())
        val s = opened(f)
        failure("incomplete") { s.listChildren(space, space) }
        assertEquals(33, f.calls.size)
        assertFalse(s.canDownload(space, "$space!001"))
        val other = Fixture(reply(next = token(1)))
        failure("incomplete") { opened(other) }
        assertEquals(1, other.calls.size)
    }

    @Test fun pageSizeAndAggregateItemLimitsAreEnforced() {
        val tooBig = (1..201).map { file("%04d".format(java.util.Locale.ROOT, it)) }
        val f = Fixture(spaces(), reply(*tooBig.toTypedArray(), next = token(201)))
        failure("incomplete") { opened(f).listChildren(space, space) }
        assertEquals(2, f.calls.size)
        val pages = (0 until 25).map { page ->
            val records = (1..200).map { file("%04d".format(java.util.Locale.ROOT, page * 200 + it)) }
            reply(*records.toTypedArray(), next = token((page + 1) * 200))
        }
        val all = Fixture(spaces(), *pages.toTypedArray())
        val s = opened(all)
        failure("incomplete") { s.listChildren(space, space) }
        assertEquals(26, all.calls.size)
        assertFalse(s.canDownload(space, "$space!0001"))
    }
}
