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

    @Test fun summaryOfVisibleDirectFiles() {
        assertEquals(ListingSummary(0,1,4,1,java.math.BigInteger.valueOf(22),1,0), summarizeListing(rows))
        assertEquals(ListingSummary(0,0,1,0,java.math.BigInteger.valueOf(12),0,0),
            summarizeListing(organizeItems(rows,type=FolderType.Images)))
    }
    @Test fun summaryDoesNotOverflowOrCountUnknownAndNonfiles() {
        val items = listOf(OrganizeItem("a","a","file",Long.MAX_VALUE),OrganizeItem("b","b","file",Long.MAX_VALUE),
            OrganizeItem("c","c","file",0),OrganizeItem("d","d","file",-1),OrganizeItem("e","e","file"),
            OrganizeItem("f","f","folder",123),OrganizeItem("g","g","space",456),OrganizeItem("h","h","other",789))
        assertEquals(ListingSummary(1,1,5,1,java.math.BigInteger("18446744073709551614"),2,1), summarizeListing(items))
        assertEquals(ListingSummary(0,0,0,0,java.math.BigInteger.ZERO,0,0),summarizeListing(emptyList()))
    }
    @Test fun ancestorOnlyTruncatesExistingPath() {
        val path = listOf(FolderStep("root","Space"),FolderStep("a","Projects"),FolderStep("b","Archive"))
        assertEquals(path.take(1),ancestorPath(path,0))
        assertEquals(path.take(2),ancestorPath(path,1))
        assertNull(ancestorPath(path,-1))
        assertNull(ancestorPath(path,2))
        assertNull(ancestorPath(path,Int.MAX_VALUE))
        assertNull(ancestorPath(emptyList(),0))
        assertEquals(3,path.size)
    }
    @Test fun pathValidationRejectsWrongRootCycleAndExcessDepth() {
        val space = GraphSpace("space","Space","root")
        val path = listOf(FolderStep("root","Space"),FolderStep("a","Projects"))
        assertTrue(validFolderPath(space,path))
        assertTrue(validFolderPath(null,emptyList()))
        assertFalse(validFolderPath(null,path))
        assertFalse(validFolderPath(space,emptyList()))
        assertFalse(validFolderPath(space,path.drop(1)))
        assertFalse(validFolderPath(space,path+path.first()))
        assertFalse(validFolderPath(space,path+(0..63).map { FolderStep("item"+it,"Folder") }))
    }
    @Test fun smallestKnownDirectFilesFirstAndStableTies() {
        val extra = listOf(OrganizeItem("zero","zero","file",0),
            OrganizeItem("negative","negative","file",-1), OrganizeItem("folder","A folder","folder",100),
            OrganizeItem("tie","Café Report.PDF","file",8))
        assertEquals(listOf("folder","b","zero","d","a","tie","c","f","negative","e"),
            organizeItems(rows+extra,sort=FolderSort.Smallest).map { it.id })
        assertEquals(listOf("folder","tie","zero","negative"),
            organizeItems(extra,sort=FolderSort.Size).map { it.id })
    }
    @Test fun emptyAndUnknownSizeAreDistinctFileFilters() {
        val extra = listOf(OrganizeItem("zero","zero","file",0),
            OrganizeItem("invalid","invalid","file",-1), OrganizeItem("folder0","folder","folder",0))
        assertEquals(listOf("zero"), organizeItems(rows+extra,type=FolderType.Empty).map { it.id })
        assertEquals(listOf("invalid","e"), organizeItems(rows+extra,type=FolderType.UnknownSize).map { it.id })
        assertTrue(organizeItems(rows+extra,query="missing",type=FolderType.Empty).isEmpty())
    }
    @Test fun summarySeparatesVisibleEmptyAndUnknownFiles() {
        val items = rows + listOf(OrganizeItem("zero","zero","file",0),
            OrganizeItem("empty-folder","empty folder","folder",0),OrganizeItem("invalid","invalid","file",-1))
        val empty = summarizeListing(organizeItems(items,type=FolderType.Empty))
        assertEquals(1,empty.files); assertEquals(1,empty.emptyFiles)
        assertEquals(java.math.BigInteger.ZERO,empty.knownBytes); assertEquals(0,empty.unknownSizes)
        val unknown = summarizeListing(organizeItems(items,type=FolderType.UnknownSize))
        assertEquals(2,unknown.files); assertEquals(0,unknown.emptyFiles); assertEquals(2,unknown.unknownSizes)
    }
    @Test fun sixteenFolderColorsAreScopedAndResettable() {
        assertEquals(16,FolderColor.entries.size)
        assertEquals(16,FolderColor.entries.map { it.argb }.distinct().size)
        var colors = emptyMap<FavoriteKey,FolderColor>()
        for (color in FolderColor.entries) {
            colors = setFolderColor(colors,"space",rows[1],color)!!
            assertEquals(color,folderColor(colors,"space",rows[1]))
        }
        assertNull(folderColor(colors,"other",rows[1]))
        assertNull(setFolderColor(colors,"space",rows[0],FolderColor.Red))
        assertNull(setFolderColor(colors,"",rows[1],FolderColor.Red))
        assertTrue(setFolderColor(colors,"space",rows[1],null)!!.isEmpty())
    }
    @Test fun folderColorLimitAllowsReplacementAndRemoval() {
        val colors = (0 until 5000).associate { FavoriteKey("space",it.toString()) to FolderColor.Red }
        assertNull(setFolderColor(colors,"space",rows[1],FolderColor.Blue))
        val item = OrganizeItem("0","Existing","folder")
        assertEquals(FolderColor.Blue,folderColor(setFolderColor(colors,"space",item,FolderColor.Blue)!!,"space",item))
        assertEquals(4999,setFolderColor(colors,"space",item,null)!!.size)
    }
    @Test fun advancedNameTermsCombinePhrasesAndExclusions() {
        assertEquals(listOf("a"),organizeItems(rows,query="report -archive").map { it.id })
        assertEquals(listOf("a"),organizeItems(rows,query="\"cafe\u0301 report\"").map { it.id })
        assertEquals(listOf("d"),organizeItems(rows,query="report -\"café report\"").map { it.id })
        assertEquals(listOf("d"),organizeItems(rows,query="\"report archive\"",type=FolderType.Archives).map { it.id })
        for (query in listOf("\"report","\"\"","\"report\"x","report\""))
            assertTrue(organizeItems(rows,query=query).isEmpty())
    }
    @Test fun colorAndExtensionQueriesAreScopedAndComposable() {
        val colors = setFolderColor(emptyMap(),"space",rows[1],FolderColor.Purple)!!
        fun search(query: String, space: String = "space") =
            organizeItems(rows,query=query,space=space,colors=colors).map { it.id }
        assertEquals(listOf("b"),search("color:purple photos"))
        assertTrue(search("color:default").isEmpty())
        assertEquals(listOf("b"),search("color:default","other"))
        assertTrue(search("color:default","").isEmpty())
        assertTrue(search("-color:purple").isEmpty())
        assertEquals(listOf("a"),search("report ext:PDF"))
        assertEquals(listOf("d"),search("report -ext:pdf"))
        assertTrue(search("-color:unknown").isEmpty())
        assertTrue(search("ext:").isEmpty())
        assertEquals(listOf("literal"),organizeItems(listOf(OrganizeItem("literal","color:purple","file")),
            query="\"color:purple\"").map { it.id })
    }
    @Test fun inclusiveByteRangesOnlyMatchKnownCrossPlatformSafeSizes() {
        val all = rows + listOf(OrganizeItem("zero","zero.pdf","file",0),
            OrganizeItem("big","big","file",9007199254740991L),
            OrganizeItem("invalid","invalid","file",9007199254740992L),
            OrganizeItem("folder","folder","folder",8))
        fun search(query: String) = organizeItems(all,query=query).map { it.id }
        assertEquals(listOf("a","d"),search("minbytes:2 maxbytes:8"))
        assertEquals(listOf("zero"),search("maxbytes:0"))
        assertEquals(listOf("big"),search("minbytes:9007199254740991"))
        assertEquals(listOf("a"),search("report minbytes:2 ext:pdf"))
        assertEquals(listOf("d","zero"),search("-minbytes:8"))
        for(q in listOf("minbytes:","maxbytes:-1","minbytes:1.5","minbytes:9007199254740992","-maxbytes:bad","minbytes:8 maxbytes:2"))
            assertTrue(search(q).isEmpty())
    }
}
