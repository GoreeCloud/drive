// SPDX-License-Identifier: Apache-2.0
package com.goreecloud.drive

import java.io.ByteArrayInputStream
import java.net.URI
import java.security.MessageDigest
import org.junit.Assert.*
import org.junit.Test

class UploadTest {
    private val space = "storage\$space"
    private val item = "$space!new"
    private val cap = "/data/fixture.header.signature"
    private val chunk = 1024 * 1024
    private val bytes = ByteArray(chunk + 3) { 97 }
    private val token = "fixture.test-token"
    private val name = "Upload.txt"
    private data class Call(val url: URI, val method: String, val token: String?, val headers: Map<String,String>, val size: Int, val text: String?)
    private fun tus(status: Int, vararg headers: Pair<String,String>) = UploadReply(status, mapOf("Tus-Resumable" to "1.0.0", *headers))
    private fun receipt(size: Int = bytes.size, path: String = cap) = UploadReply(200, mapOf("Content-Type" to "application/json"), """{"uploadUrl":"$path","protocol":"tus","uploadLength":$size}""".toByteArray())
    private fun head(offset: Int, size: Int = bytes.size) = tus(200, "Upload-Length" to "$size", "Upload-Offset" to "$offset")
    private fun patch(offset: Int, id: String = item) = tus(204, "Upload-Offset" to "$offset", "OC-FileId" to id)
    private inner class Fixture(
        replies: List<Any>, enabled: Boolean = true, origin: String = "https://127.0.0.1:8443",
        var entries: String = "[]", var downloaded: ByteArray = bytes,
        var readId: String = item, var downloadStatus: Int = 200, var earlyReads: Int = 0
    ) {
        val queue = ArrayDeque(replies)
        val calls = mutableListOf<Call>()
        var reads = 0
        var lists = 0
        var onTransfer: (() -> Unit)? = null
        val session = GraphSession(origin, token,
            transport = GraphTransport { url, auth, guard ->
                guard(); assertEquals(token, auth)
                val json = if (url.path.endsWith("/me/drives")) """{"value":[{"id":"$space","name":"Fixture","root":{"id":"$space"}}]}"""
                else { lists++; """{"value":$entries}""" }
                GraphReply(200, "application/json", json.toByteArray())
            },
            downloadTransport = DownloadTransport { url, auth, _, guard ->
                guard(); assertEquals(token, auth); assertEquals("/dav/spaces/$item", url.path); reads++
                DownloadReply(if (earlyReads-- > 0) 425 else downloadStatus, readId, downloaded.size.toString(), null, null, downloaded.copyOf())
            }, processingDelayMillis = 1, developmentWrites = enabled,
            uploadTransport = UploadTransport { url, method, auth, headers, body, guard ->
                guard()
                calls += Call(url, method, auth, headers, body?.size ?: 0, if (method == "POST") body?.decodeToString() else null)
                val reply = queue.removeFirst()
                onTransfer?.invoke()
                if (reply is Exception) throw reply
                reply as UploadReply
            })
        init { session.listSpaces(); session.listChildren(space, space) }
        fun published() { entries = """[{"id":"$item","name":"$name","file":{},"size":${bytes.size}}]""" }
        fun start() = session.startUpload(space, space, name, bytes)
    }
    private fun fails(code: String, action: () -> Unit) {
        try { action(); fail("expected $code") } catch (e: GraphFailure) { assertEquals(code, e.code) }
    }
    @Test fun verifiedUpload() {
        val f = Fixture(listOf(receipt(), head(0), patch(chunk), patch(bytes.size)))
        f.published()
        val result = f.start()
        assertEquals(item, result.id)
        assertEquals(MessageDigest.getInstance("SHA-256").digest(bytes).joinToString("") { "%02x".format(it) }, result.digest)
        assertNull(f.session.uploadState())
        assertEquals(1, f.reads); assertEquals(2, f.lists)
        assertEquals(listOf("POST","HEAD","PATCH","PATCH"), f.calls.map { it.method })
        assertEquals(token, f.calls.first().token)
        assertEquals("*", f.calls.first().headers["If-None-Match"])
        assertEquals("fail", org.json.JSONObject(f.calls.first().text!!).getJSONObject("item").getString("@microsoft.graph.conflictBehavior"))
        f.calls.drop(1).forEach { assertNull(it.token); assertEquals(cap, it.url.path) }
        assertEquals(listOf(chunk, 3), f.calls.filter { it.method == "PATCH" }.map { it.size })
    }
    @Test fun resumesFromServerOffset() {
        val f = Fixture(listOf(receipt(), head(0), patch(chunk), java.io.IOException("lost"), head(chunk+1), patch(bytes.size)))
        f.published()
        fails("network") { f.start() }
        assertEquals("paused", f.session.uploadState()?.phase)
        fails("busy") { f.session.listSpaces() }
        f.session.resumeUpload()
        assertEquals(listOf("0", "$chunk", "${chunk+1}"), f.calls.filter { it.method == "PATCH" }.map { it.headers["Upload-Offset"] })
        assertEquals(1, f.calls.count { it.method == "POST" })
    }
    @Test fun lostFinalReceiptRequiresKnownIdentity() {
        val f = Fixture(listOf(receipt(), head(0), patch(chunk), java.io.IOException(), tus(404)))
        f.published(); fails("network") { f.start() }; f.session.resumeUpload()
        assertEquals(2, f.calls.count { it.method == "PATCH" })
        val small = Fixture(listOf(receipt(3), head(0,3), java.io.IOException(), tus(404)))
        fails("network") { small.session.startUpload(space,space,name,byteArrayOf(1,2,3)) }
        fails("uncertain") { small.session.resumeUpload() }
    }
    @Test fun explicitCancellationAndAmbiguousDelete() {
        val f = Fixture(listOf(receipt(), head(0), patch(chunk), tus(503), head(chunk), tus(204)))
        fails("network") { f.start() }; f.session.cancelUpload()
        assertNull(f.session.uploadState()); assertEquals(listOf("HEAD","DELETE"), f.calls.takeLast(2).map { it.method })
        val lost = Fixture(listOf(receipt(), head(0), patch(chunk), tus(503), head(chunk), java.io.IOException()))
        fails("network") { lost.start() }; fails("uncertain") { lost.session.cancelUpload() }
        fails("uncertain") { lost.session.resumeUpload() }
        assertEquals(1, lost.calls.count { it.method == "DELETE" })
    }
    @Test fun admissionAndPortableNames() {
        for (f in listOf(Fixture(emptyList(), enabled=false), Fixture(emptyList(), origin="https://drive.example.test"))) {
            fails("denied") { f.start() }; assertTrue(f.calls.isEmpty())
        }
        val f = Fixture(emptyList(), entries="""[{"id":"$item","name":"UPLOAD.TXT","file":{},"size":1}]""")
        fails("conflict") { f.start() }
        for (n in listOf("../escape","CON.txt","a%2fb","bad-chunking-id-1-2","a\u200Db",""))
            fails("invalid") { f.session.startUpload(space,space,n,bytes) }
        fails("invalid") { f.session.startUpload(space,space,"empty",byteArrayOf()) }
        fails("denied") { f.session.startUpload(space,"$space!foreign",name,bytes) }
        assertTrue(f.calls.isEmpty())
    }
    @Test fun malformedReceiptNeverRetries() {
        for (r in listOf(receipt(path="https://other.invalid/data/a.b.c"), receipt(path="/data/a.b.c?x"), receipt(1),
            UploadReply(200, mapOf("Content-Type" to "application/json"), """{"uploadUrl":"$cap","uploadUrl":"$cap","protocol":"tus","uploadLength":${bytes.size}}""".toByteArray()), java.io.IOException())) {
            val f = Fixture(listOf(r))
            fails("uncertain") { f.start() }; fails("uncertain") { f.session.resumeUpload() }
            assertEquals(1, f.calls.size)
        }
    }
    @Test fun offsetIdentityAndExpiryRefused() {
        for (replies in listOf(listOf(receipt(), head(1)), listOf(receipt(), head(0), patch(chunk,"other\$space!new")), listOf(receipt(),head(0),patch(chunk),patch(bytes.size,"$space!other")))) {
            val f = Fixture(replies); fails("uncertain") { f.start() }; assertEquals(0, f.reads)
        }
        val f = Fixture(listOf(receipt(),tus(410))); fails("expired") { f.start() }; assertEquals("uncertain",f.session.uploadState()?.phase)
    }
    @Test fun readbackMismatchAndRetry() {
        val mismatch = Fixture(listOf(receipt(),head(0),patch(chunk),patch(bytes.size)), downloaded=ByteArray(bytes.size))
        mismatch.published(); fails("integrity") { mismatch.start() }
        val retry = Fixture(listOf(receipt(),head(0),patch(chunk),patch(bytes.size)),downloadStatus=503)
        retry.published(); fails("network") { retry.start() }; assertEquals("verify",retry.session.uploadState()?.phase)
        retry.downloadStatus=200; retry.session.resumeUpload()
        assertEquals(2,retry.calls.count { it.method=="PATCH" }); assertEquals(2,retry.reads)
    }
    @Test fun readbackWaitsWhileTheServerProcessesTheUpload() {
        val brief = Fixture(listOf(receipt(),head(0),patch(chunk),patch(bytes.size)), earlyReads=2)
        brief.published(); brief.start()
        assertEquals(3,brief.reads); assertEquals(2,brief.calls.count { it.method=="PATCH" })
        // A server that never finishes leaves a resumable, not a failed, upload.
        val stuck = Fixture(listOf(receipt(),head(0),patch(chunk),patch(bytes.size)), earlyReads=1000)
        stuck.published(); fails("network") { stuck.start() }; assertEquals("verify",stuck.session.uploadState()?.phase)
        stuck.earlyReads=0; stuck.session.resumeUpload()
        assertEquals(2,stuck.calls.count { it.method=="PATCH" })
    }
    @Test fun delayedInitiationCannotSurviveDisconnect() {
        val f = Fixture(listOf(receipt()))
        f.onTransfer = { f.session.close() }
        fails("session") { f.start() }
        assertNull(f.session.uploadState())
        assertEquals(1, f.calls.size)
        fails("session") { f.session.resumeUpload() }
    }
    @Test fun knownConflictAndIndependentReadbackIdentity() {
        val f = Fixture(listOf(tus(412)))
        fails("conflict") { f.start() }
        assertNull(f.session.uploadState()); assertFalse(f.session.canUpload(space,space))
        val wrong = Fixture(listOf(receipt(),head(0),patch(chunk),patch(bytes.size)), readId="$space!other")
        wrong.published()
        fails("uncertain") { wrong.start() }
        assertEquals("uncertain",wrong.session.uploadState()?.phase)
    }
    @Test fun sourceReaderBounds() {
        assertArrayEquals(byteArrayOf(1,2,3),readUpload(ByteArrayInputStream(byteArrayOf(1,2,3))))
        fails("invalid") { readUpload(ByteArrayInputStream(byteArrayOf())) }
        fails("invalid") { readUpload(ByteArrayInputStream(ByteArray(UPLOAD_MAX_BYTES+1))) }
    }
}
