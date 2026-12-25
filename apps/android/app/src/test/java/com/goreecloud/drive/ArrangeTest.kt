// SPDX-License-Identifier: Apache-2.0
package com.goreecloud.drive

import java.util.Locale
import org.junit.Assert.*
import org.junit.Test

class ArrangeTest {
    private fun item(name: String, folder: Boolean = false, size: Long? = 1, modified: Long? = 1) = Item("a\$b!$name", "a\$b", name, if (folder) Kind.Folder else Kind.File, if (folder) null else size, modified)
    private fun names(list: List<Item>) = list.map { it.name }

    @Test fun foldersComeFirstAndNamesAsPeopleExpect() {
        val list = listOf(item("zebra"), item("Éclair"), item("apple"), item("Eclipse"), item("Work", true), item("art", true), item("Banana"))
        assertEquals(listOf("art", "Work", "apple", "Banana", "Éclair", "Eclipse", "zebra"), names(arrange(list, Order.Name, Locale.ENGLISH)))
    }
    @Test fun otherOrdersFallBackToTheName() {
        val list = listOf(item("b", size = 5, modified = 9), item("a", size = 5, modified = null), item("c", size = 70, modified = 3), item("folder", true))
        assertEquals(listOf("folder", "b", "c", "a"), names(arrange(list, Order.Newest, Locale.ENGLISH)))
        assertEquals(listOf("folder", "c", "a", "b"), names(arrange(list, Order.Largest, Locale.ENGLISH)))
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
    @Test fun namesInTheCacheCannotLeaveIt() {
        assertEquals("_.._etc_passwd", localName("/../etc/passwd")); assertEquals("file", localName("..")); assertEquals("a_b.txt", localName("a\u0000b.txt")); assertEquals(120, localName("x".repeat(300)).length)
        assertEquals("photo.jpg", localName("photo.jpg"))
    }
}
