// SPDX-License-Identifier: Apache-2.0
package com.goreecloud.drive

import java.text.Normalizer
import java.util.Locale

internal enum class FolderType(val label: String) {
    All("All items"), Folders("Folders"), Documents("Documents"), Images("Images"),
    Media("Audio & video"), Archives("Archives"), Other("Other")
}
internal enum class FolderSort(val label: String) {
    Name("Name A–Z"), Reverse("Name Z–A"), Size("Largest first")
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

internal fun organizeItems(items: List<OrganizeItem>, query: String = "", type: FolderType = FolderType.All,
    sort: FolderSort = FolderSort.Name, onlyFavorites: Boolean = false,
    favorites: Set<FavoriteKey> = emptySet(), space: String = ""): List<OrganizeItem> {
    val words = fold(query.take(256)).trim().split(Regex("\\s+")).filter { it.isNotEmpty() }
    return items.filter { item ->
        (type == FolderType.All || classifyItem(item) == type) &&
            (!onlyFavorites || FavoriteKey(space, item.id) in favorites) &&
            words.all { fold(item.name).contains(it) }
    }.sortedWith { a, b ->
        val group = (if (classifyItem(b) == FolderType.Folders) 1 else 0) -
            (if (classifyItem(a) == FolderType.Folders) 1 else 0)
        if (group != 0) group
        else {
            val sizeOrder = if (sort == FolderSort.Size) when {
                a.size == null && b.size != null -> 1
                a.size != null && b.size == null -> -1
                a.size != null && b.size != null -> b.size.compareTo(a.size)
                else -> 0
            } else 0
            val nameOrder = if (sort == FolderSort.Reverse) fold(b.name).compareTo(fold(a.name)) else fold(a.name).compareTo(fold(b.name))
            if (sizeOrder != 0) sizeOrder else if (nameOrder != 0) nameOrder else a.id.compareTo(b.id)
        }
    }
}
