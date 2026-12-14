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

internal fun organizeItems(items: List<OrganizeItem>, query: String = "", type: FolderType = FolderType.All,
    sort: FolderSort = FolderSort.Name, onlyFavorites: Boolean = false,
    favorites: Set<FavoriteKey> = emptySet(), space: String = ""): List<OrganizeItem> {
    val words = fold(query.take(256)).trim().split(Regex("\\s+")).filter { it.isNotEmpty() }
    return items.filter { item ->
        matchesType(item, type) &&
            (!onlyFavorites || FavoriteKey(space, item.id) in favorites) &&
            words.all { fold(item.name).contains(it) }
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
