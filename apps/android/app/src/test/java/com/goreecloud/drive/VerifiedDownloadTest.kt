package com.goreecloud.drive

import java.io.ByteArrayInputStream
import java.io.ByteArrayOutputStream
import java.io.OutputStream
import org.junit.Assert.*
import org.junit.Test

class VerifiedDownloadTest {
    private val sid = "storage${'$'}space"
    private val item = "$sid!file"
    private val hash = "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"
    private val origin = "https://drive.example.test"
    private val token = "fixture.test-token"
    private fun response(body: String = "abc", status: Int = 200, id: String? = item,
        length: String? = "3", range: String? = null, encoding: String? = null) =
        DownloadReply(status, id, length, range, encoding, body.toByteArray())
    private fun fixture(transport: DownloadTransport, file: String = item, size: Long = 3,
        remote: String = ""): GraphSession {
        val graph = GraphTransport { url, _, _ ->
            val json = when {
                url.path.endsWith("/me/drives") -> """{"value":[{"id":"$sid","name":"Fixture","root":{"id":"$sid"}}]}"""
                url.path.endsWith("/children") && url.path.contains("!folder") -> """{"value":[]}"""
                else -> """{"value":[{"id":"$file","name":"File","file":{},"size":$size$remote},{"id":"$sid!folder","name":"Folder","folder":{}}]}"""
            }
            GraphReply(200, "application/json", json.toByteArray())
        }
        return GraphSession(origin, token, graph, transport).also { it.listSpaces(); it.listChildren(sid, sid) }
    }
    private fun fails(code: String, action: () -> Unit) =
        assertEquals(code, assertThrows(GraphFailure::class.java) { action() }.code)

    @Test fun exactRouteAndVerifiedOutput() {
        val s = fixture(DownloadTransport { url, sent, size, guard ->
            assertEquals("$origin/dav/spaces/storage%24space%21file", url.toString())
            assertEquals(token, sent); assertEquals(3, size); guard()
            response()
        })
        assertTrue(s.canDownload(sid, item))
        val verified = s.downloadVerified(sid, item, hash.uppercase())
        assertEquals(hash, verified.digest); assertEquals(3, verified.size)
        val out = ByteArrayOutputStream()
        verified.writeTo(out)
        assertArrayEquals("abc".toByteArray(), out.toByteArray())
    }
    @Test fun invalidFingerprintAndWrongScopeNeverCallNetwork() {
        val s = fixture(DownloadTransport { _, _, _, _ -> error("unexpected request") })
        fails("invalid") { s.downloadVerified(sid, item, "") }
        fails("denied") { s.downloadVerified("other", item, hash) }
        fails("denied") { s.downloadVerified(sid, "$sid!folder", hash) }
        fails("invalid") { s.downloadVerified(sid, "../file", hash) }
    }
    @Test fun rejectsBadIdentityAndHeaders() {
        for (r in listOf(response(id = null), response(id = "other"), response(length = "4"),
            response(length = "+3"), response(range = "bytes 0-2/3"), response(encoding = "gzip"))) {
            val s = fixture(DownloadTransport { _, _, _, _ -> r })
            fails("invalid") { s.downloadVerified(sid, item, hash) }
        }
    }
    @Test fun mismatchAndIncorrectBodySizeRejected() {
        for ((body, code) in listOf("abd" to "integrity", "ab" to "invalid", "abcd" to "invalid")) {
            val s = fixture(DownloadTransport { _, _, _, _ -> response(body) })
            fails(code) { s.downloadVerified(sid, item, hash) }
        }
    }
    @Test fun statusAndSessionExpiry() {
        for ((status, code) in listOf(302 to "network", 206 to "network", 403 to "denied", 404 to "denied", 401 to "session")) {
            val s = fixture(DownloadTransport { _, _, _, _ -> response(status = status) })
            fails(code) { s.downloadVerified(sid, item, hash) }
            if (status == 401) {
                assertFalse(s.canDownload(sid, item))
                fails("session") { s.listSpaces() }
            }
        }
    }
    @Test fun staleFolderAndClosedSessionRefused() {
        val s = fixture(DownloadTransport { _, _, _, _ -> error("unexpected request") })
        s.listChildren(sid, "$sid!folder")
        assertFalse(s.canDownload(sid, item))
        fails("denied") { s.downloadVerified(sid, item, hash) }
        s.close(); fails("session") { s.downloadVerified(sid, item, hash) }
    }
    @Test fun oversizedRemoteAndCrossSpaceEntriesNotAdmitted() {
        val unused = DownloadTransport { _, _, _, _ -> error("unexpected request") }
        for (s in listOf(fixture(unused, size = DOWNLOAD_MAX_BYTES.toLong() + 1),
            fixture(unused, remote = ""","remoteItem":{}"""), fixture(unused, file = "other${'$'}space!file"))) {
            assertFalse(s.canDownload(sid, item))
            fails("denied") { s.downloadVerified(sid, item, hash) }
        }
    }
    @Test fun closeDuringTransferPreventsPublication() {
        lateinit var s: GraphSession
        s = fixture(DownloadTransport { _, _, _, _ -> s.close(); response() })
        fails("session") { s.downloadVerified(sid, item, hash) }
    }
    @Test fun boundedReadAndZeroLength() {
        val input = ByteArrayInputStream("abcdef".toByteArray())
        fails("invalid") { readDownload(input, 3) {} }
        assertEquals(2, input.available())
        fails("invalid") { readDownload(ByteArrayInputStream("ab".toByteArray()), 3) {} }
        assertEquals(0, readDownload(ByteArrayInputStream(byteArrayOf()), 0) {}.size)
        assertArrayEquals("abc".toByteArray(), readDownload(ByteArrayInputStream("abc".toByteArray()), 3) {})
    }
    @Test fun verifiedBytesCannotBeChangedViaTransportBuffer() {
        val bytes = "abc".toByteArray()
        val result = VerifiedDownload.verify(bytes, hash)
        bytes.fill(0)
        val out = ByteArrayOutputStream(); result.writeTo(out)
        assertEquals("abc", out.toString("UTF-8"))
    }
    @Test fun outputFailureAndCancellationPropagate() {
        val result = VerifiedDownload.verify("abc".toByteArray(), hash)
        assertThrows(java.io.IOException::class.java) {
            result.writeTo(object : OutputStream() {
                override fun write(b: Int) { throw java.io.IOException("synthetic") }
            })
        }
        val out = ByteArrayOutputStream()
        assertThrows(java.util.concurrent.CancellationException::class.java) {
            result.writeTo(out) { throw java.util.concurrent.CancellationException() }
        }
        assertEquals(0, out.size())
    }
    @Test fun filenameIsLocalAndBounded() {
        assertEquals("drive-.._unsafe", safeDownloadName("../unsafe"))
        assertEquals("drive-file", safeDownloadName("..."))
        assertTrue(safeDownloadName("x".repeat(300)).length <= 166)
    }
}
