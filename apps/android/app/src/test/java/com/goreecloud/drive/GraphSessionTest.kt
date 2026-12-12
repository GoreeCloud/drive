package com.goreecloud.drive

import java.io.ByteArrayInputStream
import java.net.URI
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import kotlin.concurrent.thread
import org.junit.Assert.*
import org.junit.Test

class GraphSessionTest {
    private val origin = "https://drive.example.test"
    private val token = "fixture.test-token"
    private val sid = "storage${'$'}space"
    private val fid = "$sid!folder"
    private val space = """{"id":"$sid","name":"Fixture","root":{"id":"$sid"}}"""
    private val folder = """{"id":"$fid","name":"Projects","folder":{}}"""
    private val file = """{"id":"$sid!file","name":"<img src=x>","file":{},"size":3}"""
    private fun reply(body: String, status: Int = 200, type: String = "application/json") =
        GraphReply(status, type, body.toByteArray())
    private fun list(vararg records: String) = """{"value":[${records.joinToString(",")}]}"""
    private class Fixture(vararg replies: GraphReply) : GraphTransport {
        val calls = mutableListOf<Pair<URI, String>>()
        val queue = ArrayDeque(replies.toList())
        override fun get(url: URI, token: String, checkActive: () -> Unit): GraphReply {
            checkActive(); calls.add(url to token); return queue.removeFirst()
        }
    }
    private fun session(f: GraphTransport) = GraphSession(origin, token, f)
    private fun failure(code: String, action: () -> Unit) {
        assertEquals(code, assertThrows(GraphFailure::class.java) { action() }.code)
    }
    @Test fun routesAndScope() {
        val f = Fixture(reply(list(space)), reply(list(folder, file)), reply("{}"))
        val s = session(f)
        failure("denied") { s.listChildren(sid, sid) }
        assertEquals(listOf(GraphSpace(sid, "Fixture", sid)), s.listSpaces())
        val records = s.listChildren(sid, sid)
        assertEquals(GraphKind.Folder, records[0].kind)
        assertEquals("<img src=x>", records[1].name)
        assertEquals(3L, records[1].size)
        failure("denied") { s.listChildren(sid, "$sid!file") }
        assertTrue(s.listChildren(sid, fid).isEmpty())
        assertEquals(listOf("$origin/graph/v1.0/me/drives",
            "$origin/graph/v1.0/drives/storage%24space/items/storage%24space/children?gc-page-size=200",
            "$origin/graph/v1.0/drives/storage%24space/items/storage%24space%21folder/children?gc-page-size=200"),
            f.calls.map { it.first.toString() })
        assertTrue(f.calls.all { it.second == token })
    }
    @Test fun rejectsUnsafeOriginsAndTokens() {
        for (url in listOf("http://drive.example.test", "$origin/", "$origin/x", "$origin?q=x",
            "https://user:secret@drive.example.test", "$origin#x", "$origin:0", "$origin:65536", "$origin:", " $origin"))
            failure("invalid") { GraphSession(url, token) }
        for (t in listOf("", "line\ninjection", "a b", "x".repeat(8195)))
            failure("invalid") { GraphSession(origin, t) }
    }
    @Test fun emptyResponses() {
        for (body in listOf("null", "{}", """{"value":[]}"""))
            assertTrue(session(Fixture(reply(body))).listSpaces().isEmpty())
    }
    @Test fun malformedOrPartialInventories() {
        for (body in listOf(list(space, space), list("""{"id":"a","name":"a"}"""),
            """{"value":[], "@odata.nextLink":"https://evil.test/"}""",
            """{"value":null}""", """{"error":"private"}""", "[]", "{"))
            assertThrows(GraphFailure::class.java) { session(Fixture(reply(body))).listSpaces() }
    }
    @Test fun redirectsAndDenials() {
        for ((status, code) in listOf(302 to "network", 403 to "denied", 404 to "denied", 500 to "network"))
            failure(code) { session(Fixture(reply("""{"secret":"private"}""", status))).listSpaces() }
    }
    @Test fun unauthorizedClosesSession() {
        val f = Fixture(reply("{}", 401)); val s = session(f)
        failure("session") { s.listSpaces() }; failure("session") { s.listSpaces() }
        assertEquals(1, f.calls.size)
    }
    @Test fun malformedEncodingAndContentType() {
        for (r in listOf(reply("{}", type = "text/html"), reply("{} trailing"),
            GraphReply(200, "application/json", byteArrayOf(0xc3.toByte(), 0x28)),
            GraphReply(200, "application/json", ByteArray(GRAPH_MAX_BODY + 1))))
            failure("invalid") { session(Fixture(r)).listSpaces() }
    }
    @Test fun rejectsDeepAndExtendedJsonBeforePlatformParser() {
        for (body in listOf("[".repeat(65) + "0" + "]".repeat(65),
            "{/*comment*/}", "{'value':[]}", "{}" + '\u0000'))
            failure("invalid") { session(Fixture(reply(body))).listSpaces() }
        val withBrackets = space.replace("Fixture", "Name [with] {brackets}")
        assertEquals("Name [with] {brackets}", session(Fixture(reply(list(withBrackets)))).listSpaces().single().name)
    }
    @Test fun totalSessionFolderLimitAcrossSpaces() {
        val other = space.replace(sid, "other")
        val replies = mutableListOf(reply(list(space, other)))
        for (batch in 0 until 10) {
            val records = (0 until 5000).map { n ->
                """{"id":"f-$batch-$n","name":"folder","folder":{}}"""
            }
            replies.add(reply(list(*records.toTypedArray())))
        }
        val s = session(Fixture(*replies.toTypedArray()))
        s.listSpaces()
        for (batch in 0 until 9)
            assertEquals(5000, s.listChildren(if (batch % 2 == 0) sid else "other", if (batch % 2 == 0) sid else "other").size)
        failure("invalid") { s.listChildren("other", "other") }
    }
    @Test fun sizeBoundReadsAtMostOneExtraByte() {
        val input = ByteArrayInputStream(ByteArray(GRAPH_MAX_BODY + 9))
        failure("invalid") { readGraphBytes(input) {} }
        assertEquals(8, input.available())
        assertEquals(GRAPH_MAX_BODY, readGraphBytes(ByteArrayInputStream(ByteArray(GRAPH_MAX_BODY))) {}.size)
    }
    @Test fun remoteFolderAndUnsafeIdsAreRefused() {
        val f = Fixture(reply(list(space)), reply(list(folder.dropLast(1) + ""","remoteItem":{}}""")))
        val s = session(f); s.listSpaces()
        assertEquals(GraphKind.Other, s.listChildren(sid, sid).single().kind)
        failure("denied") { s.listChildren(sid, fid) }; failure("invalid") { s.listChildren(sid, "../x") }
        assertEquals(2, f.calls.size)
    }
    @Test fun closedDuringRequestCannotPublish() {
        lateinit var s: GraphSession
        s = session(GraphTransport { _, _, _ -> s.close(); reply(list(space)) })
        failure("session") { s.listSpaces() }; failure("session") { s.listChildren(sid, sid) }
    }
    @Test fun concurrentDiscoveryRefused() {
        val entered = CountDownLatch(1); val release = CountDownLatch(1)
        val s = session(GraphTransport { _, _, _ ->
            entered.countDown(); check(release.await(5, TimeUnit.SECONDS)); reply(list(space))
        })
        var result: List<GraphSpace>? = null
        val t = thread { result = s.listSpaces() }
        try { assertTrue(entered.await(5, TimeUnit.SECONDS)); failure("busy") { s.listSpaces() } }
        finally { release.countDown(); t.join(6000) }
        assertFalse(t.isAlive); assertEquals(1, result?.size)
    }
}
