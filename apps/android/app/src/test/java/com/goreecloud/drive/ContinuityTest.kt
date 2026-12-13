// SPDX-License-Identifier: Apache-2.0
package com.goreecloud.drive

import java.io.ByteArrayInputStream
import java.io.ByteArrayOutputStream
import java.io.IOException
import java.security.MessageDigest
import java.util.concurrent.CancellationException
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import kotlin.concurrent.thread
import org.junit.Assert.*
import org.junit.Test

class ContinuityTest {
    private val space = "storage${'$'}space"
    private val item = "$space!file"
    private val folder = "$space!folder"
    private val origin = "https://drive.example.test"
    private val token = "fixture.test-token"
    private val data = ByteArray(RANGE_BYTES + 3) { (it % 251).toByte() }
    private val expected = digest(data)
    private fun digest(bytes: ByteArray) =
        MessageDigest.getInstance("SHA-256").digest(bytes).joinToString("") { "%02x".format(it) }

    private fun reply(r: ByteRange, version: String? = "\"v1\"", status: Int = 206, id: String? = item,
        body: ByteArray = data.copyOfRange(r.start, r.end + 1),
        contentRange: String? = "bytes ${r.start}-${r.end}/${r.total}",
        length: String? = r.count.toString(), encoding: String? = null) =
        RangeReply(status, id, contentRange, version, length, encoding, body)

    private fun fixture(range: RangeTransport, size: Int = data.size, fileId: String = item): GraphSession {
        val graph = GraphTransport { url, _, _ ->
            val json = when {
                url.path.endsWith("/me/drives") -> """{"value":[{"id":"$space","name":"Fixture","root":{"id":"$space"}}]}"""
                url.path.contains("!folder/children") -> """{"value":[]}"""
                else -> """{"value":[{"id":"$fileId","name":"File","file":{},"size":$size},{"id":"$folder","name":"Folder","folder":{}}]}"""
            }
            GraphReply(200, "application/json", json.toByteArray())
        }
        return GraphSession(origin, token, graph, rangeTransport = range).also {
            it.listSpaces(); it.listChildren(space, space)
        }
    }
    private fun fails(code: String, action: () -> Unit) =
        assertEquals(code, assertThrows(GraphFailure::class.java) { action() }.code)

    @Test fun resumesExactRangeAfter503AndVerifiesWholeFile() {
        val calls = mutableListOf<ByteRange>()
        val s = fixture(RangeTransport { url, sent, range, guard ->
            assertEquals("$origin/dav/spaces/storage%24space%21file", url.toString())
            assertEquals(token, sent); guard(); calls += range
            reply(range, status = if (calls.size == 2) 503 else 206)
        })
        val progress = mutableListOf<TransferProgress>()
        fails("network") { s.resumeVerified(space, item, expected, onProgress = { progress += it }) }
        assertEquals(TransferProgress(RANGE_BYTES, data.size),progress.last())
        val result = s.resumeVerified(space, item, expected.uppercase())
        assertEquals(expected,result.digest)
        assertEquals(listOf(0,RANGE_BYTES,RANGE_BYTES),calls.map { it.start })
        assertEquals(listOf(null,"\"v1\"","\"v1\""),calls.map { it.etag })
        val output = ByteArrayOutputStream(); result.writeTo(output)
        assertArrayEquals(data,output.toByteArray())
    }
    @Test fun pauseAfterCompleteChunkKeepsCheckpoint() {
        val calls = mutableListOf<ByteRange>()
        val s = fixture(RangeTransport { _, _, range, _ -> calls += range; reply(range) })
        var paused = false
        fails("network") {
            s.resumeVerified(space,item,expected,onProgress={if(it.received==RANGE_BYTES)paused=true},paused={paused})
        }
        assertEquals(1,calls.size)
        assertEquals(expected,s.resumeVerified(space,item,expected).digest)
        assertEquals(RANGE_BYTES,calls.last().start)
    }
    @Test fun pauseAfterFinalChunkRetriesVerificationWithoutGet() {
        var calls=0; var paused=false
        val s=fixture(RangeTransport { _,_,r,_->calls++;reply(r) })
        fails("network") {
            s.resumeVerified(space,item,expected,onProgress={if(it.received==it.total)paused=true},paused={paused})
        }
        assertEquals(2,calls)
        assertEquals(expected,s.resumeVerified(space,item,expected).digest)
        assertEquals(2,calls)
    }
    @Test fun shortRangeAndIoFailureRetryWithoutCommittingPartialData() {
        val starts=mutableListOf<Int>()
        val s=fixture(RangeTransport { _,_,r,_->
            starts+=r.start
            when(starts.size){
                2->reply(r,body=byteArrayOf(1))
                3->throw IOException("synthetic interruption")
                else->reply(r)
            }
        })
        repeat(2){fails("network"){s.resumeVerified(space,item,expected)}}
        assertEquals(expected,s.resumeVerified(space,item,expected).digest)
        assertEquals(listOf(0,RANGE_BYTES,RANGE_BYTES,RANGE_BYTES),starts)
    }
    @Test fun changedOrWeakVersionRequiresRestart() {
        for(version in listOf("\"v2\"","W/\"v1\"",null,"unquoted")){
            val starts=mutableListOf<Int>()
            val s=fixture(RangeTransport { _,_,r,_-> starts+=r.start;reply(r,version=if(starts.size==2)version else "\"v1\"") })
            fails("stale"){s.resumeVerified(space,item,expected)}
            assertEquals(expected,s.resumeVerified(space,item,expected).digest)
            assertEquals(listOf(0,RANGE_BYTES,0,RANGE_BYTES),starts)
        }
    }
    @Test fun wrongIdentityBoundsEncodingAndOverlongBodyRefused() {
        val invalid: List<(ByteRange)->RangeReply> = listOf(
            {reply(it,id="other")},{reply(it,contentRange="bytes 1-2/3")},
            {reply(it,length="+1")},{reply(it,encoding="gzip")},{reply(it,body=ByteArray(it.count+1))}
        )
        for(build in invalid){
            val s=fixture(RangeTransport { _,_,r,_->build(r) })
            fails("invalid"){s.resumeVerified(space,item,expected)}
        }
    }
    @Test fun statusHandlingAndExpiry() {
        for((status,code) in listOf(200 to "stale",412 to "stale",416 to "stale",302 to "invalid",403 to "denied",404 to "denied",401 to "session")){
            val s=fixture(RangeTransport { _,_,r,_->reply(r,status=status) })
            fails(code){s.resumeVerified(space,item,expected)}
            if(status==401)fails("session"){s.listSpaces()}
        }
    }
    @Test fun unchangedVersionDoesNotPermitWrongDigest() {
        val s=fixture(RangeTransport { _,_,r,_-> reply(r,body=ByteArray(r.count)) })
        fails("integrity"){s.resumeVerified(space,item,expected)}
    }
    @Test fun scopeAndFingerprintRefusedBeforeAnyRequest() {
        val unused=RangeTransport { _,_,_,_->error("unexpected range") }
        val s=fixture(unused)
        fails("invalid"){s.resumeVerified(space,item,"")}
        fails("denied"){s.resumeVerified("other",item,expected)}
        fails("denied"){s.resumeVerified(space,folder,expected)}
        s.listChildren(space,folder)
        fails("denied"){s.resumeVerified(space,item,expected)}
        for(size in listOf(0,DOWNLOAD_MAX_BYTES+1)){
            val other=fixture(unused,size=size)
            assertFalse(other.canResume(space,item))
            fails("denied"){other.resumeVerified(space,item,expected)}
        }
    }
    @Test fun clearAndNavigationDiscardCompletedRanges() {
        val starts=mutableListOf<Int>()
        val s=fixture(RangeTransport { _,_,r,_->starts+=r.start;reply(r,status=if(starts.size==2||starts.size==4)503 else 206) })
        fails("network"){s.resumeVerified(space,item,expected)}
        s.clearContinuity()
        fails("network"){s.resumeVerified(space,item,expected)}
        s.listChildren(space,folder);s.listChildren(space,space)
        assertEquals(expected,s.resumeVerified(space,item,expected).digest)
        assertEquals(listOf(0,RANGE_BYTES,0,RANGE_BYTES,0,RANGE_BYTES),starts)
    }
    @Test fun closeDuringResponseFencesPublication() {
        lateinit var s: GraphSession
        s=fixture(RangeTransport { _,_,r,_->s.close();reply(r) })
        fails("session"){s.resumeVerified(space,item,expected)}
        assertFalse(s.canResume(space,item))
    }
    @Test fun concurrentRequestsRefusedAndCancellationClearsCheckpoint() {
        val entered=CountDownLatch(1);val release=CountDownLatch(1)
        val starts=mutableListOf<Int>()
        val s=fixture(RangeTransport { _,_,r,_->
            starts+=r.start
            if(starts.size==2){entered.countDown();check(release.await(5,TimeUnit.SECONDS));throw CancellationException()}
            reply(r)
        })
        var failure: Exception?=null
        val t=thread {try{s.resumeVerified(space,item,expected)}catch(e:Exception){failure=e}}
        try{assertTrue(entered.await(5,TimeUnit.SECONDS));fails("busy"){s.listSpaces()}}
        finally{release.countDown();t.join(6000)}
        assertFalse(t.isAlive);assertTrue(failure is CancellationException)
        assertEquals(expected,s.resumeVerified(space,item,expected).digest)
        assertEquals(listOf(0,RANGE_BYTES,0,RANGE_BYTES),starts)
    }
    @Test fun boundedRangeReaderConsumesAtMostOneExtraByte() {
        val over=ByteArrayInputStream("abcdef".toByteArray())
        fails("invalid"){readRange(over,3){}}
        assertEquals(2,over.available())
        fails("network"){readRange(ByteArrayInputStream("ab".toByteArray()),3){}}
        assertArrayEquals("abc".toByteArray(),readRange(ByteArrayInputStream("abc".toByteArray()),3){})
    }
}
