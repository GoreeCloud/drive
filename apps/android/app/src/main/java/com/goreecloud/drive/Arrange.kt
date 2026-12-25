// SPDX-License-Identifier: Apache-2.0
package com.goreecloud.drive

import java.text.Collator
import java.util.Locale

internal enum class Order(val label: String) { Name("Name"), Newest("Last changed"), Largest("Size") }
internal enum class FileType { Folder, Image, Video, Audio, Pdf, Sheet, Slides, Document, Archive, Code, File }
private val ENDINGS = mapOf(
    FileType.Image to "png jpg jpeg gif webp avif bmp heic heif tif tiff svg raw dng",
    FileType.Video to "mp4 m4v mov mkv webm avi mpg mpeg 3gp",
    FileType.Audio to "mp3 m4a aac wav flac ogg opus wma",
    FileType.Pdf to "pdf",
    FileType.Sheet to "xls xlsx ods csv tsv numbers",
    FileType.Slides to "ppt pptx odp key",
    FileType.Document to "doc docx odt rtf txt md pages epub log",
    FileType.Archive to "zip tar gz tgz 7z rar bz2 xz zst",
    FileType.Code to "js mjs ts jsx tsx css html htm json xml yml yaml toml ini sh py go rs java kt c h cpp cs php rb sql"
).flatMap { (type, list) -> list.split(' ').map { it to type } }.toMap()
internal fun ending(name: String): String = name.lastIndexOf('.').let { if (it > 0) name.substring(it + 1).lowercase(Locale.ROOT) else "" }
internal fun fileType(name: String, folder: Boolean): FileType = if (folder) FileType.Folder else ENDINGS[ending(name)] ?: FileType.File
/** The server makes pictures of these. */
internal fun hasPicture(item: Item): Boolean = item.kind == Kind.File && ending(item.name) in setOf("jpg", "jpeg", "png", "gif", "webp", "bmp", "tif", "tiff") && (item.size ?: 0) in 1..50_000_000

internal fun arrange(items: List<Item>, order: Order, locale: Locale = Locale.getDefault()): List<Item> {
    // As people expect it in their language: upper and lower case and accents next to each other.
    val collator = Collator.getInstance(locale).apply { strength = Collator.SECONDARY }
    val byName = Comparator<Item> { a, b -> collator.compare(a.name, b.name) }.thenBy { it.name }.thenBy { it.id }
    val inner = when (order) {
        Order.Name -> byName
        Order.Newest -> compareByDescending<Item> { it.modified ?: Long.MIN_VALUE }.then(byName)
        Order.Largest -> compareByDescending<Item> { it.size ?: -1 }.then(byName)
    }
    return items.sortedWith(compareBy<Item> { it.kind != Kind.Folder }.then(inner))
}
internal fun formatSize(bytes: Long): String {
    if (bytes < 1000) return if (bytes == 1L) "1 byte" else "$bytes bytes"
    var n = bytes.toDouble()
    var unit = -1
    while (unit < 0 || n >= 999.5 && unit < 3) { n /= 1000; unit++ }
    return (if (n < 9.95) "%.1f".format(n).removeSuffix(".0").removeSuffix(",0") else "%.0f".format(n)) + " " + listOf("KB", "MB", "GB", "TB")[unit]
}
/** For the cache of this app, where another app opens it. The person sees the real name elsewhere. */
internal fun localName(name: String): String = name.map { if (it.code < 32 || it in "/\\:*?\"<>|") '_' else it }.joinToString("").trim('.', ' ').takeLast(120).ifEmpty { "file" }
