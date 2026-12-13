package com.goreecloud.drive
import org.junit.Assert.*
import org.junit.Test
import java.io.ByteArrayInputStream
class IntegrityTest {
    private val abc = "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"
    @Test fun knownDigest() { assertEquals(IntegrityResult(abc, 3L, null), checkIntegrity("abc".byteInputStream(), "")) }
    @Test fun match() { assertEquals(true, checkIntegrity("abc".byteInputStream(), abc.uppercase()).matches) }
    @Test fun mismatch() { assertEquals(false, checkIntegrity("abd".byteInputStream(), abc).matches) }
    @Test fun empty() { assertEquals(0L, checkIntegrity(byteArrayOf().inputStream(), "").bytes) }
    @Test fun limit() {
        val stream = ByteArrayInputStream("abcdefgh".toByteArray())
        assertThrows(IllegalArgumentException::class.java) { checkIntegrity(stream, "", 3) }
        assertEquals(4, stream.available())
    }
    @Test fun invalidDoesNotRead() {
        val stream = "abc".byteInputStream()
        assertThrows(IllegalArgumentException::class.java) { checkIntegrity(stream, "bad") }
        assertEquals(3, stream.available())
    }
}
