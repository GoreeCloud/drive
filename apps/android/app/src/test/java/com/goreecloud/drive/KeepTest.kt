// SPDX-License-Identifier: Apache-2.0
package com.goreecloud.drive

import java.io.File
import org.junit.After
import org.junit.Assert.*
import org.junit.Before
import org.junit.Test

class KeepTest {
    private val server = FixtureDrive()
    private val s = server.space
    private val tokens = Tokens(SignIn(server), null, Account(server.origin.toString(), "${server.provider}/o/drive/", "person-1", "Alex", server.access, server.refresh, Long.MAX_VALUE, Long.MAX_VALUE), {})
    private val client = DriveClient(server.origin, server, tokens) { }
    private val folder = File.createTempFile("keep", "").also { it.delete() }
    private var room = 10_000_000_000L
    private var keep = Keep(folder) { room }
    private lateinit var own: Space

    @Before fun start() { own = client.spaces().single(); keep.load("me") }
    @After fun end() { folder.deleteRecursively() }
    private fun bytes(n: Int, seed: Int = 1) = ByteArray(n) { (it * 31 * seed + (it shr 8) * 7).toByte() }
    private fun get(name: String, parent: String = s) = client.children(s, parent).single { it.name == name }
    /** Everything that can be done now. Returns what was downloaded. */
    private fun run(net: Net = Net.Free, wifiOnly: Boolean = true, all: Boolean = true): List<String> {
        val names = mutableListOf<String>()
        repeat(6) { n ->
            for (id in keep.toCheck(all && n == 0)) keep.check(client, id)
            var again = false; keep.renew()
            while (true) { val i = keep.next(net, wifiOnly) ?: break; names += i.name; if (!keep.fetch(client, i)) again = true }
            if (!again) return names
        }
        return names
    }
    private fun mark(id: String, net: Net = Net.Free) = keep.marks(net, true)[id] ?: Badge.DRIVE
    private fun open(item: Item) = keep.file(item, true)?.readBytes()
    private fun copies() = File(folder, "files").walk().filter { it.isFile }.map { it.name }.toList().sorted()

    private class Tree(val top: FixtureDrive.Node, val inner: FixtureDrive.Node, val a: FixtureDrive.Node, val b: FixtureDrive.Node, val c: FixtureDrive.Node)
    private fun tree(): Tree { val top = server.add("House", folder = true); val inner = server.add("Plans", top.id, true)
        return Tree(top, inner, server.add("a.txt", top.id, data = bytes(10)), server.add("b.pdf", inner.id, data = bytes(200_000, 3)), server.add("empty.txt", inner.id)) }

    @Test fun aFolderIsKeptWithEverythingInIt() {
        val t = tree(); server.add("other.txt", data = bytes(5)); keep.add(get("House"), own)
        assertEquals(State.Down, mark(t.top.id).state); assertEquals(State.Drive, mark("$s!x").state)
        assertEquals(listOf("a.txt", "b.pdf", "empty.txt"), run())
        assertArrayEquals(t.b.data, open(get("b.pdf", t.inner.id))); assertEquals(0, open(get("empty.txt", t.inner.id))!!.size)
        for (id in listOf(t.top.id, t.inner.id, t.a.id, t.b.id, t.c.id)) assertEquals(State.Phone, mark(id).state)
        assertEquals(3, mark(t.top.id).files); assertEquals(200_010L, keep.kept(keep.marks(Net.Free, true)).single().bytes)
        assertEquals(setOf("a.txt", "Plans"), keep.children(t.top.id)!!.map { it.name }.toSet()); assertNull(keep.children("$s!x"))
        assertEquals("House", keep.rootOf(t.b.id)!!.name); assertTrue(keep.isRoot(t.top.id)); assertFalse(keep.isRoot(t.b.id))
    }
    @Test fun onlyWhatChangedIsReadAndDownloadedAgain() {
        val t = tree(); keep.add(get("House"), own); run(); server.calls.clear()
        assertEquals(emptyList<String>(), run()); assertEquals(1, server.calls.size)
        t.b.data = bytes(1000, 5); t.b.modified += 5000
        val now = get("b.pdf", t.inner.id); assertNull(open(now)); assertNotNull(keep.file(now, false))
        keep.check(client, t.top.id); assertEquals("Waiting for its turn", mark(t.b.id).label); assertEquals(State.Wait, mark(t.top.id).state)
        assertEquals(listOf("b.pdf"), run()); assertArrayEquals(t.b.data, open(now)); assertEquals(3, copies().size)
    }
    @Test fun newRenamedMovedAndDeletedFilesFollow() {
        val t = tree(); keep.add(get("House"), own); run()
        t.a.name = "c.txt"; t.a.parent = t.inner.id; server.nodes.remove(t.c.id); server.add("new.txt", t.top.id, data = bytes(7))
        // What was moved or renamed is not downloaded again.
        assertEquals(listOf("new.txt"), run()); assertEquals(listOf("b.pdf", "c.txt", "new.txt"), copies())
        assertArrayEquals(t.a.data, open(get("c.txt", t.inner.id))); assertEquals(State.Drive, mark(t.c.id).state)
        server.nodes.remove(t.inner.id); server.nodes.remove(t.a.id); server.nodes.remove(t.b.id); run(); assertEquals(listOf("new.txt"), copies())
    }
    @Test fun aBrokenLookNeverDeletesAndIsRepeated() {
        val t = tree(); keep.add(get("House"), own); run()
        t.a.parent = t.inner.id; var reads = 0
        server.fault = { if (it.url.path.endsWith("/children") && reads++ >= 1) FixtureDrive.offline() else null }
        assertEquals("network", assertThrows(DriveFailure::class.java) { run() }.code); assertEquals(3, copies().size)
        server.fault = null; assertEquals(emptyList<String>(), run()); assertEquals(3, copies().size); assertEquals(t.inner.id, client.one(t.a.id)!!.let { t.a.parent }); assertEquals(setOf("Plans"), keep.children(t.top.id)!!.map { it.name }.toSet())
    }
    @Test fun whoeverMayNotOpenItAnyMoreKeepsNoCopy() {
        val t = tree(); keep.add(get("House"), own); run(); server.nodes.remove(t.top.id)
        run(); assertEquals(emptyList<String>(), copies()); assertEquals(State.Bad, mark(t.top.id).state); assertEquals(Keep.GONE, mark(t.top.id).why); assertEquals(1, keep.tops().size)
        keep.remove(t.top.id); assertTrue(keep.empty)
    }
    @Test fun pausesAndWaitsForWiFi() {
        val t = tree(); keep.add(get("House"), own); keep.check(client, t.top.id)
        assertNull(keep.next(Net.Metered, true)); assertEquals("Waiting for Wi-Fi", mark(t.top.id, Net.Metered).label); assertEquals("Waiting for a connection", mark(t.a.id, Net.None).label)
        keep.pause(t.top.id, true); assertNull(keep.next(Net.Free, true)); assertEquals(State.Stop, mark(t.top.id).state); assertTrue(keep.halted(t.a.id, Net.Free, true))
        keep.pause(t.top.id, false); assertTrue(keep.halted(t.a.id, Net.Metered, true)); keep.anyway(t.top.id); assertFalse(keep.halted(t.a.id, Net.Metered, true))
        assertEquals(3, run(Net.Metered).size); assertEquals(State.Phone, mark(t.top.id).state)
        // Mobile data was meant for this once.
        server.add("later.txt", t.top.id, data = bytes(9)); assertEquals(0, run(Net.Metered).size); assertEquals(1, run(Net.Metered, false).size)
    }
    @Test fun anInterruptedDownloadGoesOnWhereItStopped() {
        val t = tree(); val item = get("b.pdf", t.inner.id); keep.add(item, own); run(all = false).let { assertEquals(listOf("b.pdf"), it) }; keep.remove(item.id)
        keep.add(item, own); keep.check(client, item.id); var pieces = 0
        server.lost = { if (it.stream != null && ++pieces == 2) throw InterruptedException() }
        assertThrows(InterruptedException::class.java) { keep.fetch(client, keep.next(Net.Free, true)!!) }
        keep.save(); keep = Keep(folder) { room }; keep.load("me"); assertEquals(State.Wait, mark(item.id).state)
        val asked = mutableListOf<String>(); server.lost = null; server.fault = { a -> a.headers["Range"]?.let { asked += it }; null }
        keep.renew(); assertTrue(keep.fetch(client, keep.next(Net.Free, true)!!)); assertEquals(listOf("bytes=131072-199999"), asked); assertArrayEquals(t.b.data, open(item))
    }
    @Test fun aPartOfAnOlderContentIsNotContinued() {
        val t = tree(); val item = get("b.pdf", t.inner.id); keep.add(item, own); keep.check(client, item.id); var pieces = 0
        server.lost = { if (it.stream != null && ++pieces == 2) throw InterruptedException() }
        assertThrows(InterruptedException::class.java) { keep.fetch(client, keep.next(Net.Free, true)!!) }
        server.lost = null; t.b.data = bytes(200_000, 9); t.b.modified += 9000
        run(all = false); run(); assertArrayEquals(t.b.data, open(get("b.pdf", t.inner.id)))
    }
    @Test fun whatDoesNotWorkIsSaidAndTriedAgain() {
        val t = tree(); keep.add(get("House"), own); room = 1000; run()
        assertEquals(State.Bad, mark(t.b.id).state); assertTrue(mark(t.top.id).why.contains("not enough space")); assertEquals(0, run().size)
        room = 10_000_000_000; keep.again(t.top.id); assertEquals(3, run().size); assertEquals(State.Phone, mark(t.top.id).state)
    }
    @Test fun aChosenFileComesAlongWithItsFolder() {
        val t = tree(); val inner = get("Plans", t.top.id); keep.add(inner, own); run(); assertEquals(2, copies().size)
        keep.add(get("House"), own); server.calls.clear(); assertEquals(listOf("a.txt"), run()); assertEquals(listOf("House"), keep.tops().map { it.name })
        keep.add(inner, own); assertEquals(1, keep.tops().size); assertEquals("House", keep.rootOf(t.b.id)!!.name)
        keep.remove(t.top.id); assertEquals(emptyList<String>(), copies())
    }
    @Test fun itIsThereAfterARestartAndOnlyForTheSamePerson() {
        val t = tree(); keep.know(listOf(own)); keep.add(get("House"), own); run(); keep.save()
        keep = Keep(folder) { room }; keep.load("me"); assertEquals(listOf(own.copy(used = null, total = null)), keep.spaces); assertEquals(State.Phone, mark(t.top.id).state); assertArrayEquals(t.a.data, open(get("a.txt", t.top.id)))
        // A copy that was damaged or is gone is noticed.
        File(folder, "files").walk().first { it.name == "a.txt" }.delete(); keep.load("me"); assertEquals(listOf("a.txt"), run()); keep.save()
        File(folder, "files/strange").mkdirs(); keep.load("me"); assertFalse(File(folder, "files/strange").exists())
        keep.load("somebody else"); assertTrue(keep.empty); assertEquals(emptyList<String>(), copies())
        keep.load("me"); assertTrue(keep.empty)
        folder.mkdirs(); File(folder, "index.json").writeText("{"); keep.load("me"); assertTrue(keep.empty)
    }
    @Test fun anEndedSessionIsNotHidden() {
        tree(); keep.add(get("House"), own); server.access = "x"; server.refresh = "y"
        assertEquals("session", assertThrows(DriveFailure::class.java) { run() }.code)
    }
}
