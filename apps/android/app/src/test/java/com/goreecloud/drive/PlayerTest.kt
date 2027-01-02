// SPDX-License-Identifier: Apache-2.0
package com.goreecloud.drive

import org.junit.Assert.*
import org.junit.Test

class PlayerTest {
    private val server = FixtureDrive()
    private val s = server.space
    private val tokens = Tokens(SignIn(server), null, Account(server.origin.toString(), "${server.provider}/o/drive/", "person-1", "Alex", server.access, server.refresh, Long.MAX_VALUE, Long.MAX_VALUE), {})
    private val client = DriveClient(server.origin, server, tokens) { }
    private fun bytes(n: Int) = ByteArray(n) { (it * 31 + (it shr 8) * 7).toByte() }

    @Test fun aFileIsReadInPiecesAndEachOnlyOnce() {
        val size = Pieces.PIECE.toInt() * 3 + 1000; val data = bytes(size); val asked = mutableListOf<Pair<Long, Int>>()
        val p = Pieces(size.toLong()) { from, length -> asked += from to length; data.copyOfRange(from.toInt(), from.toInt() + length) }
        val all = ByteArray(size); var at = 0
        while (true) { val n = p.read(at.toLong(), all, at, minOf(70_000, size - at).coerceAtLeast(1).coerceAtMost(size - at)); if (n <= 0) break; at += n }
        assertEquals(size, at); assertArrayEquals(data, all); assertEquals(4, asked.size); assertEquals(1000, asked.last().second)
        assertEquals(-1, p.read(size.toLong(), all, 0, 10)); assertEquals(0, p.read(5, all, 0, 0)); assertEquals(1000, p.read(size - 1000L, all, 0, 5000)); assertEquals(4, asked.size)
    }
    @Test fun theNextPieceIsReadyBeforeItIsNeeded() {
        val data = bytes(1000); val asked = mutableListOf<Long>(); val beside = ArrayDeque<Runnable>(); var broken = false
        val p = Pieces(1000, 100, { beside += it }) { from, length -> if (broken) throw java.io.IOException("lost"); asked += from; data.copyOfRange(from.toInt(), from.toInt() + length) }
        val to = ByteArray(100); assertEquals(10, p.read(5, to, 0, 10)); assertEquals(listOf(0L), asked); beside.removeFirst().run(); assertEquals(listOf(0L, 100L), asked)
        assertEquals(50, p.read(100, to, 0, 50)); assertEquals(listOf(0L, 100L), asked)
        // What failed beside is asked for again when it is needed, and then said.
        broken = true; beside.removeFirst().run(); assertThrows(java.io.IOException::class.java) { p.read(200, to, 0, 10) }
        broken = false; assertEquals(10, p.read(200, to, 0, 10)); assertEquals(data[200], to[0]); assertEquals(100, p.read(900, to, 0, 500)); assertEquals(-1, p.read(1000, to, 0, 1))
    }
    @Test fun aPieceIsCheckedAndAChangeIsRefused() {
        val n = server.add("song.mp3", data = bytes(100_000)); val item = client.children(s, s).single()
        val (tag, first) = client.piece(item, 0, 4096, null); assertArrayEquals(n.data.copyOf(4096), first)
        assertArrayEquals(n.data.copyOfRange(99_000, 100_000), client.piece(item, 99_000, 1000, tag).second)
        // A lost answer is asked for again and not added to what came before it.
        var left = 1; server.lost = { if (left-- > 0) FixtureDrive.offline() }; assertArrayEquals(n.data.copyOfRange(10, 5010), client.piece(item, 10, 5000, tag).second); server.lost = null
        for ((from, length) in listOf(-1L to 10, 99_999L to 2, 0L to 0, 0L to 5_000_000)) assertEquals("invalid", assertThrows(DriveFailure::class.java) { client.piece(item, from, length, null) }.code)
        n.data = bytes(100_000).reversedArray(); n.modified += 5000; assertEquals("stale", assertThrows(DriveFailure::class.java) { client.piece(item, 0, 10, tag) }.code)
        server.nodes.clear(); assertEquals("denied", assertThrows(DriveFailure::class.java) { client.piece(item, 0, 10, null) }.code)
    }
    @Test fun timesAndKindsOfSound() {
        assertEquals("1:18", clock(78_400)); assertEquals("0:00", clock(-5)); assertEquals("1:02:03", clock(3_723_000))
        assertEquals(Sound.Music, soundOf("Morning light.mp3", listOf("Music"))); assertEquals(Sound.Recording, soundOf("Grandpa tells a story.m4a", emptyList())); assertEquals(Sound.Book, soundOf("The garden book, chapter 4.mp3", emptyList()))
        assertEquals(Sound.Talk, soundOf("Kitchen talk 12.mp3", emptyList())); assertEquals(Sound.Talk, soundOf("12.mp3", listOf("Podcasts"))); assertEquals(Sound.Music, soundOf("Bookends.mp3", listOf("Podcasts", "Songs")))
        for (k in Sound.entries) assertTrue(k.sign in SIGNS)
    }
}
