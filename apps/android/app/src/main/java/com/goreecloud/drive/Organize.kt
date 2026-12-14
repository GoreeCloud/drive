// SPDX-License-Identifier: Apache-2.0
package com.goreecloud.drive

import java.math.BigInteger
import java.text.Normalizer
import java.util.Locale

internal enum class FolderType(val label: String) {
    All("All items"), Folders("Folders"), Documents("Documents"), Images("Images"),
    Media("Audio & video"), Archives("Archives"), Other("Other"), Empty("Empty files"), UnknownSize("Unknown file size")
}
internal enum class FolderSort(val label: String) {
    Name("Name A–Z"), Reverse("Name Z–A"), Size("Largest first"), Smallest("Smallest first")
}
internal data class OrganizeItem(val id: String, val name: String, val kind: String, val size: Long? = null)
internal data class FavoriteKey(val space: String, val item: String)
internal enum class FolderColor(val label: String, val argb: Long) {
    Red("Red",0xFFDC2626), Coral("Coral",0xFFF87171), Orange("Orange",0xFFEA580C),
    Amber("Amber",0xFFD97706), Yellow("Yellow",0xFFEAB308), Lime("Lime",0xFF84CC16),
    Green("Green",0xFF16A34A), Mint("Mint",0xFF34D399), Teal("Teal",0xFF0D9488),
    Cyan("Cyan",0xFF06B6D4), Sky("Sky",0xFF38BDF8), Blue("Blue",0xFF2563EB),
    Indigo("Indigo",0xFF4F46E5), Purple("Purple",0xFF9333EA), Pink("Pink",0xFFDB2777),
    Slate("Slate",0xFF64748B)
}
internal fun setFolderColor(colors: Map<FavoriteKey, FolderColor>, space: String,
    item: OrganizeItem, color: FolderColor?): Map<FavoriteKey, FolderColor>? {
    if (space.isEmpty() || item.kind != "folder" || item.id.isEmpty()) return null
    val key = FavoriteKey(space, item.id)
    if (color == null) return colors - key
    if (key !in colors && colors.size >= 5000) return null
    return colors + (key to color)
}
internal fun folderColor(colors: Map<FavoriteKey, FolderColor>, space: String,
    item: OrganizeItem): FolderColor? =
    if (space.isNotEmpty() && item.kind == "folder") colors[FavoriteKey(space, item.id)] else null

private fun fold(s: String) = Normalizer.normalize(s, Normalizer.Form.NFC).lowercase(Locale.ROOT)
private val extensions = mapOf(
    FolderType.Documents to setOf("pdf","txt","md","doc","docx","odt","rtf","ppt","pptx","odp","xls","xlsx","ods","csv"),
    FolderType.Images to setOf("png","jpg","jpeg","gif","webp","heic","avif","svg","bmp","tiff"),
    FolderType.Media to setOf("mp3","wav","flac","ogg","m4a","mp4","mkv","mov","webm","avi"),
    FolderType.Archives to setOf("zip","tar","gz","7z","rar","bz2","xz")
)
internal fun classifyItem(item: OrganizeItem): FolderType {
    if (item.kind == "folder" || item.kind == "space") return FolderType.Folders
    if (item.kind != "file") return FolderType.Other
    val name = fold(item.name)
    val dot = name.lastIndexOf('.')
    val extension = if (dot > 0) name.substring(dot + 1) else ""
    return extensions.entries.firstOrNull { extension in it.value }?.key ?: FolderType.Other
}
internal fun toggleFavorite(favorites: Set<FavoriteKey>, key: FavoriteKey): Set<FavoriteKey>? =
    if (key in favorites) favorites - key else if (favorites.size >= 5000) null else favorites + key

private fun knownSize(item: OrganizeItem): Long? = item.size?.takeIf { item.kind == "file" && it >= 0 }
private fun matchesType(item: OrganizeItem, type: FolderType): Boolean = when (type) {
    FolderType.All -> true
    FolderType.Empty -> knownSize(item) == 0L
    FolderType.UnknownSize -> item.kind == "file" && knownSize(item) == null
    else -> classifyItem(item) == type
}

private data class NameTerm(val value: String, val exclude: Boolean, val field: String)
private fun parseNameQuery(query: String): List<NameTerm>? {
    val input = fold(query.take(256))
    val terms = mutableListOf<NameTerm>()
    var i = 0
    while (i < input.length) {
        while (i < input.length && input[i].isWhitespace()) i++
        if (i == input.length) break
        val exclude = input[i] == '-' && i + 1 < input.length && !input[i+1].isWhitespace()
        if (exclude) i++
        var value: String
        var field = "name"
        if (input[i] == '"') {
            val end = input.indexOf('"', i + 1)
            if (end < 0 || end == i + 1) return null
            value = input.substring(i + 1, end)
            i = end + 1
            if (i < input.length && !input[i].isWhitespace()) return null
        } else {
            val start = i
            while (i < input.length && !input[i].isWhitespace()) i++
            value = input.substring(start, i)
            if ('"' in value) return null
            if (value.startsWith("color:")) {
                field = "color"; value = value.substring(6)
                if (value != "default" && FolderColor.entries.none { fold(it.label) == value }) return null
            } else if (value.startsWith("ext:")) {
                field = "ext"; value = value.substring(4)
                if (!Regex("[a-z0-9]{1,16}").matches(value)) return null
            } else if (value.startsWith("minbytes:") || value.startsWith("maxbytes:")) {
                field = value.substring(0,8); value = value.substring(9)
                if (!Regex("[0-9]{1,16}").matches(value) ||
                    (value.toLongOrNull() ?: return null) > 9007199254740991L) return null
            }

        }
        terms.add(NameTerm(value,exclude,field))
    }
    return terms
}

private fun matchesTerm(item: OrganizeItem, term: NameTerm,
    colors: Map<FavoriteKey, FolderColor>, space: String): Boolean {
    return when (term.field) {
        "color" -> space.isNotEmpty() && item.kind == "folder" &&
            (((folderColor(colors,space,item)?.let { fold(it.label) } ?: "default") == term.value) != term.exclude)
        "ext" -> {
            val name = fold(item.name)
            val dot = name.lastIndexOf('.')
            item.kind == "file" && ((dot > 0 && name.substring(dot + 1) == term.value) != term.exclude)
        }
        "minbytes", "maxbytes" -> {
            val size = knownSize(item)?.takeIf { it <= 9007199254740991L } ?: return false
            val limit = term.value.toLong()
            (if (term.field == "minbytes") size >= limit else size <= limit) != term.exclude
        }
        else -> fold(item.name).contains(term.value) != term.exclude
    }
}

internal fun organizeItems(items: List<OrganizeItem>, query: String = "", type: FolderType = FolderType.All,
    sort: FolderSort = FolderSort.Name, onlyFavorites: Boolean = false,
    favorites: Set<FavoriteKey> = emptySet(), space: String = "",
    colors: Map<FavoriteKey, FolderColor> = emptyMap()): List<OrganizeItem> {
    val terms = parseNameQuery(query) ?: return emptyList()
    return items.filter { item ->
        matchesType(item, type) &&
            (!onlyFavorites || FavoriteKey(space, item.id) in favorites) &&
            terms.all { matchesTerm(item,it,colors,space) }
    }.sortedWith { a, b ->
        val group = (if (classifyItem(b) == FolderType.Folders) 1 else 0) -
            (if (classifyItem(a) == FolderType.Folders) 1 else 0)
        if (group != 0) group
        else {
            val av = knownSize(a)
            val bv = knownSize(b)
            val sizeOrder = if (sort == FolderSort.Size || sort == FolderSort.Smallest) when {
                av == null && bv != null -> 1
                av != null && bv == null -> -1
                av != null && bv != null -> if (sort == FolderSort.Smallest) av.compareTo(bv) else bv.compareTo(av)
                else -> 0
            } else 0
            val nameOrder = if (sort == FolderSort.Reverse) fold(b.name).compareTo(fold(a.name)) else fold(a.name).compareTo(fold(b.name))
            if (sizeOrder != 0) sizeOrder else if (nameOrder != 0) nameOrder else a.id.compareTo(b.id)
        }
    }
}

internal data class ListingSummary(
    val spaces: Int, val folders: Int, val files: Int, val other: Int,
    val knownBytes: BigInteger, val unknownSizes: Int, val emptyFiles: Int
)

// Direct visible file bytes only, without overflow even for multiple Long.MAX_VALUE sizes.
internal fun summarizeListing(items: List<OrganizeItem>): ListingSummary {
    var spaces = 0; var folders = 0; var files = 0; var other = 0; var unknownSizes = 0; var emptyFiles = 0
    var knownBytes = BigInteger.ZERO
    for (item in items) when (item.kind) {
        "space" -> spaces++
        "folder" -> folders++
        "file" -> {
            files++
            val size = knownSize(item)
            if (size == null) unknownSizes++
            else {
                knownBytes = knownBytes.add(BigInteger.valueOf(size))
                if (size == 0L) emptyFiles++
            }
        }
        else -> other++
    }
    return ListingSummary(spaces, folders, files, other, knownBytes, unknownSizes, emptyFiles)
}

internal data class FolderStep(val id: String, val name: String)

// A breadcrumb can only truncate the current admitted path, never add a resource.
internal fun ancestorPath(stack: List<FolderStep>, index: Int): List<FolderStep>? =
    if (index >= 0 && index < stack.lastIndex) stack.take(index + 1) else null

internal fun validFolderPath(space: GraphSpace?, stack: List<FolderStep>): Boolean =
    if (space == null) stack.isEmpty()
    else stack.size in 1..64 && stack.first().id == space.root &&
        stack.map { it.id }.distinct().size == stack.size
