package com.goreecloud.drive

import org.junit.Assert.*
import org.junit.Test

class OrganizeTest {
    private val rows = listOf(OrganizeItem("a","Café Report.PDF","file",8),
        OrganizeItem("b","Photos","folder"), OrganizeItem("c","PHOTO.jpg","file",12),
        OrganizeItem("d","report archive.ZIP","file",2), OrganizeItem("e","unknown","file"),
        OrganizeItem("f","archive.zip","other"))
    @Test fun normalizedSearch() {
        assertEquals(listOf("a"), organizeItems(rows, query = "cafe\u0301 REPORT").map { it.id })
    }
    @Test fun typeFilterUsesFacetAndExtension() {
        assertEquals(listOf("d"), organizeItems(rows, type = FolderType.Archives).map { it.id })
        assertEquals(FolderType.Other, classifyItem(OrganizeItem("x",".pdf","file")))
    }
    @Test fun deterministicSortAndOriginalUnchanged() {
        assertEquals(listOf("b","f","a","c","d","e"), organizeItems(rows).map { it.id })
        assertEquals(listOf("a","b","c","d","e","f"),rows.map { it.id })
    }
    @Test fun sizeAndReverseSort() {
        assertEquals(listOf("b","c","a","d","f","e"),organizeItems(rows,sort=FolderSort.Size).map { it.id })
        assertEquals(listOf("b","e","d","c","a","f"),organizeItems(rows,sort=FolderSort.Reverse).map { it.id })
    }
    @Test fun favoritesScopeAndNoCachedEntries() {
        val stars = setOf(FavoriteKey("space","a"),FavoriteKey("other","c"),FavoriteKey("space","missing"))
        assertEquals(listOf("a"),organizeItems(rows,onlyFavorites=true,favorites=stars,space="space").map { it.id })
        assertTrue(organizeItems(emptyList(),onlyFavorites=true,favorites=stars,space="space").isEmpty())
    }
    @Test fun favoriteCapAndRemoval() {
        val stars = (0 until 5000).map { FavoriteKey("s",it.toString()) }.toSet()
        assertNull(toggleFavorite(stars,FavoriteKey("s","new")))
        val removed = toggleFavorite(stars,FavoriteKey("s","0"))!!
        assertEquals(5000,toggleFavorite(removed,FavoriteKey("s","new"))!!.size)
    }
}
