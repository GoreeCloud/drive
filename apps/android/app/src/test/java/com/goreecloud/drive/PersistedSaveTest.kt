// SPDX-License-Identifier: Apache-2.0
package com.goreecloud.drive

import java.io.ByteArrayInputStream
import java.io.ByteArrayOutputStream
import java.io.InputStream
import java.io.OutputStream
import java.io.IOException
import java.security.MessageDigest
import java.util.concurrent.CancellationException
import org.junit.Assert.*
import org.junit.Test

class PersistedSaveTest {
    private fun verified(data: ByteArray = "abc".toByteArray()): VerifiedDownload =
        VerifiedDownload.verify(data, MessageDigest.getInstance("SHA-256").digest(data).joinToString("") { "%02x".format(it) })

    @Test fun closesWriteBeforeReadingAndClosesReadBeforeSuccess() {
        val calls = mutableListOf<String>()
        val output = object : ByteArrayOutputStream() {
            override fun close() { calls += "close-output"; super.close() }
        }
        verified().saveAndVerify(
            openOutput = { calls += "open-output"; output },
            openInput = {
                assertEquals(listOf("open-output","close-output"),calls)
                calls += "open-input"
                object : ByteArrayInputStream(output.toByteArray()) {
                    override fun close() { calls += "close-input"; super.close() }
                }
            })
        assertEquals(listOf("open-output","close-output","open-input","close-input"),calls)
        assertArrayEquals("abc".toByteArray(),output.toByteArray())
    }
    @Test fun detectsSameLengthCorruption() {
        val failure = assertThrows(GraphFailure::class.java) {
            verified().saveAndVerify({ ByteArrayOutputStream() },{ ByteArrayInputStream("abd".toByteArray()) })
        }
        assertEquals("save-readback",failure.code)
    }
    @Test fun detectsTruncationAndExcess() {
        val v = verified()
        for (text in listOf("ab","abcd")) {
            val failure = assertThrows(GraphFailure::class.java) {
                v.verifyPersisted(ByteArrayInputStream(text.toByteArray()))
            }
            assertEquals("save-readback",failure.code)
        }
        val long = ByteArrayInputStream("abcdef".toByteArray())
        assertThrows(GraphFailure::class.java) { v.verifyPersisted(long) }
        assertEquals(2,long.available())
    }
    @Test fun emptyAndMultiChunkRoundTrip() {
        for (bytes in listOf(ByteArray(0),ByteArray(180001) { (it % 251).toByte() })) {
            val output = ByteArrayOutputStream()
            verified(bytes).saveAndVerify({ output },{ ByteArrayInputStream(output.toByteArray()) })
            assertArrayEquals(bytes,output.toByteArray())
        }
    }
    @Test fun unavailableProviderAndOutputCloseFailureNeverRead() {
        val v = verified()
        for (factory in listOf<() -> OutputStream?>({ null },{ throw IOException("test") },{
            object : ByteArrayOutputStream() {
                override fun close() { throw IOException("test close") }
            }
        })) {
            val failure = assertThrows(GraphFailure::class.java) {
                v.saveAndVerify(factory,{ error("Readback must not run") })
            }
            assertEquals("save-write",failure.code)
        }
    }
    @Test fun inaccessibleOrFailedReadbackIsNotSuccess() {
        val v = verified()
        for (factory in listOf<() -> InputStream?>({ null },{ throw IOException("test") },{
            object : ByteArrayInputStream("abc".toByteArray()) {
                override fun close() { throw IOException("test close") }
            }
        })) {
            val failure = assertThrows(GraphFailure::class.java) {
                v.saveAndVerify({ ByteArrayOutputStream() },factory)
            }
            assertEquals("save-readback",failure.code)
        }
    }
    @Test fun stalledReadIsBounded() {
        var reads = 0
        val input = object : InputStream() {
            override fun read(): Int = error("unexpected extra read")
            override fun read(b: ByteArray, off: Int, len: Int): Int { reads++; return 0 }
        }
        val failure = assertThrows(GraphFailure::class.java) { verified().verifyPersisted(input) }
        assertEquals("save-readback",failure.code)
        assertEquals(100,reads)
    }
    @Test fun cancellationStopsReadbackAndClosesStreams() {
        var opened = false
        assertThrows(CancellationException::class.java) {
            verified().saveAndVerify({ opened = true; ByteArrayOutputStream() },{ error("unexpected read") }) {
                throw CancellationException()
            }
        }
        assertFalse(opened)
        var closed = false
        val input = object : ByteArrayInputStream("abc".toByteArray()) {
            override fun close() { closed = true; super.close() }
        }
        var inReadback = false
        assertThrows(CancellationException::class.java) {
            verified().saveAndVerify({ ByteArrayOutputStream() },{ inReadback = true; input }) {
                if (inReadback) throw CancellationException()
            }
        }
        assertTrue(closed)
    }
    @Test fun outputCannotMutateVerifiedSource() {
        val v = verified()
        v.writeTo(object : OutputStream() {
            override fun write(b: Int) = Unit
            override fun write(b: ByteArray, off: Int, len: Int) { b.fill(0) }
        })
        val again = ByteArrayOutputStream()
        v.writeTo(again)
        assertArrayEquals("abc".toByteArray(),again.toByteArray())
        v.verifyPersisted(ByteArrayInputStream(again.toByteArray()))
    }
}
