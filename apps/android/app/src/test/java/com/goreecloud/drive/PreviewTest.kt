package com.goreecloud.drive

import org.junit.Assert.*
import org.junit.Test
import java.security.MessageDigest

class PreviewTest {
    private fun verified(bytes: ByteArray): VerifiedDownload {
        val digest = MessageDigest.getInstance("SHA-256").digest(bytes).joinToString("") { "%02x".format(it) }
        return VerifiedDownload.verify(bytes,digest)
    }
    @Test fun literalText() {
        val text = "<script>alert(1)</script>\nCafé"
        assertEquals(text,verified(text.toByteArray()).textPreview())
    }
    @Test fun unsafeOrInvalidTextRefused() {
        for (bytes in listOf(byteArrayOf(0xff.toByte()),"a\u0000b".toByteArray(),"a\u202eb".toByteArray()))
            assertThrows(GraphFailure::class.java) { verified(bytes).textPreview() }
    }
    @Test fun previewSizeBound() {
        assertThrows(GraphFailure::class.java) { verified(ByteArray(65537)).textPreview() }
    }
}
