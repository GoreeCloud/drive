// SPDX-License-Identifier: Apache-2.0
package com.goreecloud.drive

import java.util.Locale
import kotlinx.coroutines.cancelAndJoin
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.yield
import org.junit.Assert.*
import org.junit.Test

class ArrangeTest {
    private fun item(name: String, folder: Boolean = false, size: Long? = 1, modified: Long? = 1) = Item("a\$b!$name", "a\$b", name, if (folder) Kind.Folder else Kind.File, if (folder) null else size, modified)
    private fun names(list: List<Item>) = list.map { it.name }

    @Test fun foldersComeFirstAndNamesAsPeopleExpect() {
        val list = listOf(item("zebra"), item("Éclair"), item("apple"), item("Eclipse"), item("Work", true), item("art", true), item("Banana"))
        assertEquals(listOf("art", "Work", "apple", "Banana", "Éclair", "Eclipse", "zebra"), names(arrange(list, Sorting(Order.Name), locale = Locale.ENGLISH)))
    }
    @Test fun otherOrdersFallBackToTheName() {
        val list = listOf(item("b", size = 5, modified = 9), item("a", size = 5, modified = null), item("c", size = 70, modified = 3), item("folder", true))
        assertEquals(listOf("folder", "b", "c", "a"), names(arrange(list, Sorting(Order.Newest), locale = Locale.ENGLISH)))
        assertEquals(listOf("folder", "c", "a", "b"), names(arrange(list, Sorting(Order.Largest), locale = Locale.ENGLISH)))
    }
    @Test fun theOtherWayRoundAndWithoutFoldersFirst() {
        val list = listOf(item("b", size = 5, modified = 9), item("a", size = null, modified = null), item("c", size = 70, modified = 3), item("folder", true, modified = 5))
        fun by(order: Order, turn: Boolean = false, first: Boolean = true, looks: Map<String, FolderLook> = emptyMap(), opened: Map<String, Long> = emptyMap()) = names(arrange(list, Sorting(order, turn, first), looks, opened, Locale.ENGLISH)).joinToString("")
        assertEquals("foldercba", by(Order.Name, true)); assertEquals("abcfolder", by(Order.Name, first = false)); assertEquals("bfolderca", by(Order.Newest, first = false)); assertEquals("cfolderba", by(Order.Newest, true, false))
        // What is not known stays at the end.
        assertEquals("folderbca", by(Order.Largest, true)); assertEquals("foldercab", by(Order.Opened, opened = mapOf(list[2].id to 7L)))
    }
    @Test fun colorsAndKinds() {
        val list = listOf(item("A", true), item("B", true), item("C", true), item("x.txt"), item("y.jpg"), item("z.pdf"))
        val looks = mapOf(list[0].id to FolderLook("green"), list[1].id to FolderLook("blue", "car"), list[2].id to FolderLook("", "home"))
        assertEquals("BACx.txty.jpgz.pdf", names(arrange(list, Sorting(Order.Color), looks, locale = Locale.ENGLISH)).joinToString("")); assertEquals("ABCx.txty.jpgz.pdf", names(arrange(list, Sorting(Order.Type), locale = Locale.ENGLISH)).joinToString(""))
        assertEquals(listOf("x.txt", "z.pdf"), names(list.filter(Show.Documents::fits))); assertEquals(listOf("y.jpg"), names(list.filter(Show.Pictures::fits))); assertEquals(3, list.count(Show.Folders::fits)); assertEquals(6, list.count(Show.All::fits))
        assertEquals(FileType.Mark, fileType("Plan.gmd", false)); assertTrue(Show.Documents.fits(item("Plan.gmd")))
    }
    @Test fun anOrderIsKeptAndReadAgain() {
        for (o in Order.entries) for (t in listOf(true, false)) for (f in listOf(true, false)) assertEquals(Sorting(o, t, f), Sorting.read(Sorting(o, t, f).write()))
        for (bad in listOf(null, "", "Name", "Name 1", "Name 2 1", "Nobody 0 1", "Name 0 1 1")) assertNull(Sorting.read(bad))
        assertEquals(Order.entries.toSet(), ORDERS.toSet()); assertEquals(listOf(Order.Name, Order.Newest, Order.Largest), Order.entries.take(3))
    }
    @Test fun looksAreReadAsOnTheWeb() {
        assertEquals(FolderLook("green", "home"), FolderLook.read("green home")); assertEquals(FolderLook("green"), FolderLook.read("green")); assertEquals(FolderLook("", "home"), FolderLook.read("- home"))
        for (none in listOf(null, "", "-", "GREEN", "green nothing", "green home x", "home", "<b>")) assertEquals(FolderLook.NONE, FolderLook.read(none))
        for (c in COLORS.keys + "") for (s in SIGNS.keys + "") FolderLook(c, s).let { assertEquals(it, FolderLook.read(it.write())) }
        assertEquals(9, COLORS.size); assertEquals(23, SIGNS.size); assertEquals("", FolderLook.NONE.write())
    }
    @Test fun whatIsPickedUpAgain() {
        val list = listOf(item("old", modified = 10), item("new", modified = 50), item("read", modified = 20), item("folder", true, modified = 90), item("none", modified = null))
        assertEquals(listOf("read true", "new false", "old false"), pickUp(list, mapOf(list[2].id to 70L, list[1].id to 40L)).map { it.item.name + " " + it.opened }); assertEquals(1, pickUp(list, emptyMap(), 1).size)
        val day = 86_400_000L; assertEquals(listOf(90, 1, 1, 0, 0), listOf(0L, 89 * day, 90 * day - 1, 90 * day, 95 * day).map { daysLeft(0, 90, it) })
    }
    @Test fun kindsAndPictures() {
        assertEquals(FileType.Image, fileType("A.B.JPG", false)); assertEquals(FileType.File, fileType(".jpg", false)); assertEquals(FileType.Folder, fileType("x.jpg", true)); assertEquals(FileType.File, fileType("none", false))
        assertTrue(hasPicture(item("a.png"))); assertFalse(hasPicture(item("a.heic"))); assertFalse(hasPicture(item("a.png", size = 0))); assertFalse(hasPicture(item("a.png", size = 60_000_000))); assertFalse(hasPicture(item("a.png", true)))
    }
    @Test fun sizes() {
        Locale.setDefault(Locale.ENGLISH)
        assertEquals(listOf("0 bytes", "1 byte", "999 bytes", "1 KB", "1.5 KB", "48 KB", "1 MB", "2.4 GB", "20 GB"),
            listOf(0L, 1, 999, 1000, 1500, 48_213, 999_600, 2_400_000_000, 20_000_000_000).map(::formatSize))
    }
    @Test fun muchIsDoneSeveralAtOnce() = runBlocking {
        for (bad in listOf(-1, 10)) {
            var now = 0; var most = 0; val begun = mutableListOf<Int>(); val done = mutableListOf<Int>()
            val problem = forMany((0 until 40).toList(), { n ->
                begun += n; now++; most = maxOf(most, now); if (begun.size == 1) { yield(); assertEquals(1, now) }
                delay(5); now--; if (n == bad) fail("denied", "no")
            }) { done += it }
            assertEquals(6, most); assertEquals(0, now)
            if (bad < 0) { assertNull(problem); assertEquals((0 until 40).toList(), done.sorted()) }
            else { assertEquals("denied", problem!!.code); assertTrue(begun.size in 11..16); assertEquals(begun.size - 1, done.size); assertFalse(bad in done) }
        }
        assertNull(forMany(emptyList<Int>(), { error("nothing to do") }) {})
        // The person cancels: what is under way ends, nothing new begins.
        var begun = 0; var done = 0
        val job = launch { forMany((0 until 40).toList(), { begun++; delay(20) }) { done++ } }
        while (done < 3) delay(1)
        job.cancelAndJoin(); assertEquals(begun, done); assertTrue(done < 20)
    }
    @Test fun namesInTheCacheCannotLeaveIt() {
        assertEquals("_.._etc_passwd", localName("/../etc/passwd")); assertEquals("file", localName("..")); assertEquals("a_b.txt", localName("a\u0000b.txt")); assertEquals(120, localName("x".repeat(300)).length)
        assertEquals("photo.jpg", localName("photo.jpg"))
    }
}
