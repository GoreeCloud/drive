// SPDX-License-Identifier: Apache-2.0
package com.goreecloud.drive

import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.text.Collator
import java.util.Locale

/** first and turned: what the two directions are called. New ones go to the end: the number of an order is kept on the phone. */
internal enum class Order(val label: String, val first: String, val turned: String) {
    Name("Name", "A to Z", "Z to A"), Newest("Last changed", "Newest first", "Oldest first"), Largest("Size", "Largest first", "Smallest first"),
    Opened("Last opened", "Newest first", "Oldest first"), Type("Kind", "A to Z", "Z to A"), Color("Folder color", "", "")
}
/** As they are offered. */
internal val ORDERS = listOf(Order.Name, Order.Newest, Order.Opened, Order.Largest, Order.Type, Order.Color)
internal data class Sorting(val order: Order = Order.Name, val turn: Boolean = false, val foldersFirst: Boolean = true) {
    val way get() = if (turn) order.turned else order.first
    fun write() = "${order.name} ${if (turn) 1 else 0} ${if (foldersFirst) 1 else 0}"
    companion object {
        fun read(text: String?): Sorting? {
            val (name, turn, folders) = text?.split(' ')?.takeIf { it.size == 3 && it[1] in "01" && it[2] in "01" } ?: return null
            return Sorting(Order.entries.find { it.name == name } ?: return null, turn == "1", folders == "1")
        }
    }
}
/** How files are laid out. */
internal enum class View(val label: String) { List("List"), Compact("Compact"), Tiles("Tiles"), Large("Large") }
/** Which part of a list is shown. */
internal enum class Show(val label: String) {
    All("Everything"), Folders("Folders"), Documents("Documents"), Pictures("Pictures"), Media("Music and video"), Archives("Archives"), Starred("With a star");
    fun fits(item: Item): Boolean = when (this) {
        All -> true; Starred -> item.starred; Folders -> item.kind == Kind.Folder
        else -> item.kind == Kind.File && fileType(item.name, false) in when (this) {
            Documents -> setOf(FileType.Document, FileType.Pdf, FileType.Sheet, FileType.Slides, FileType.Mark)
            Pictures -> setOf(FileType.Image); Media -> setOf(FileType.Audio, FileType.Video); else -> setOf(FileType.Archive)
        }
    }
}
internal enum class FileType { Folder, Image, Video, Audio, Pdf, Sheet, Slides, Document, Archive, Code, File, Mark }
private val ENDINGS = mapOf(
    FileType.Image to "png jpg jpeg gif webp avif bmp heic heif tif tiff svg raw dng",
    FileType.Video to "mp4 m4v mov mkv webm avi mpg mpeg 3gp",
    FileType.Audio to "mp3 m4a aac wav flac ogg opus wma",
    FileType.Pdf to "pdf",
    FileType.Sheet to "xls xlsx ods csv tsv numbers",
    FileType.Slides to "ppt pptx odp key",
    FileType.Mark to "gmd gmdx",
    FileType.Document to "doc docx odt rtf txt md pages epub log",
    FileType.Archive to "zip tar gz tgz 7z rar bz2 xz zst",
    FileType.Code to "js mjs ts jsx tsx css html htm json xml yml yaml toml ini sh py go rs java kt c h cpp cs php rb sql"
).flatMap { (type, list) -> list.split(' ').map { it to type } }.toMap()
internal fun ending(name: String): String = name.lastIndexOf('.').let { if (it > 0) name.substring(it + 1).lowercase(Locale.ROOT) else "" }
internal fun fileType(name: String, folder: Boolean): FileType = if (folder) FileType.Folder else ENDINGS[ending(name)] ?: FileType.File
/** The server makes pictures of these. */
internal fun hasPicture(item: Item): Boolean = item.kind == Kind.File && ending(item.name) in setOf("jpg", "jpeg", "png", "gif", "webp", "bmp", "tif", "tiff") && (item.size ?: 0) in 1..50_000_000

internal fun arrange(items: List<Item>, sorting: Sorting, looks: Map<String, FolderLook> = emptyMap(), opened: Map<String, Long> = emptyMap(), locale: Locale = Locale.getDefault()): List<Item> {
    // As people expect it in their language: upper and lower case and accents next to each other.
    val collator = Collator.getInstance(locale).apply { strength = Collator.SECONDARY }
    val byName = Comparator<Item> { a, b -> collator.compare(a.name, b.name) }.thenBy { it.name }.thenBy { it.id }
    // What is not known comes last, whichever way round.
    fun number(value: (Item) -> Long?) = compareBy<Item> { value(it) == null }.then(compareByDescending<Item> { value(it) ?: 0 }.let { if (sorting.turn) it.reversed() else it })
    val colors = COLORS.keys.toList()
    val inner = when (sorting.order) {
        Order.Name -> if (sorting.turn) byName.reversed() else byName
        Order.Newest -> number { it.modified }.then(byName)
        Order.Opened -> number { opened[it.id] }.then(byName)
        Order.Largest -> number { i -> i.size.takeIf { i.kind == Kind.File } }.then(byName)
        Order.Type -> compareBy<Item> { if (it.kind == Kind.Folder) "" else fileType(it.name, false).name + " " + ending(it.name) }.let { if (sorting.turn) it.reversed() else it }.then(byName)
        Order.Color -> compareBy<Item> { i -> colors.indexOf(looks[i.id]?.color).let { if (it < 0) colors.size else it } }.let { if (sorting.turn) it.reversed() else it }.then(byName)
    }
    return items.sortedWith(if (sorting.foldersFirst) compareBy<Item> { it.kind != Kind.Folder }.then(inner) else inner)
}
/** A folder with photos or videos in it, the newest first. */
internal class Album(val space: String, val path: List<String>, val items: List<Item>) {
    val name get() = path.lastOrNull() ?: "Drive"
    /** Three pictures for its cover, or one; videos only if there is no picture. */
    val covers: List<Item> get() = items.filter(::hasPicture).let { p -> if (p.size >= 3) p.take(3) else listOf(p.firstOrNull() ?: items[0]) }
}
internal fun albums(seen: List<Item>): List<Album> = seen.groupBy { it.space to it.path.orEmpty() }.map { (at, items) -> Album(at.first, at.second, items.sortedByDescending { it.modified ?: 0 }) }.sortedByDescending { it.items[0].modified ?: 0 }
/** seen: photos and videos. more: the server has more than it gave. */
internal class MediaLists(val seen: List<Item>, val audio: List<Item>, val more: Boolean) { val albums = albums(seen) }
/** Things of one day, or of one month when they are older than a week. */
internal class Span(val day: java.time.LocalDate?, val month: java.time.YearMonth, val items: List<Item>) { val key get() = (day ?: month).toString() }
internal fun byTime(items: List<Item>, zone: java.time.ZoneId = java.time.ZoneId.systemDefault(), now: Long = System.currentTimeMillis()): List<Span> {
    val today = java.time.Instant.ofEpochMilli(now).atZone(zone).toLocalDate()
    return items.sortedByDescending { it.modified ?: 0 }.groupBy { i -> java.time.Instant.ofEpochMilli(i.modified ?: 0).atZone(zone).toLocalDate().let { d -> (if (d > today.minusDays(7)) d else null) to java.time.YearMonth.from(d) } }.map { (at, list) -> Span(at.first, at.second, list) }
}
/** Whole days until the server deletes something for good. */
internal fun daysLeft(deleted: Long, days: Int, now: Long = System.currentTimeMillis()): Int = Math.ceil((deleted + days * 86_400_000L - now) / 86_400_000.0).toInt().coerceAtLeast(0)
internal data class Card(val item: Item, val at: Long, val opened: Boolean)
/** What was opened or changed last. */
internal fun pickUp(files: List<Item>, opened: Map<String, Long>, most: Int = 3): List<Card> = files.filter { it.kind == Kind.File }.distinctBy { it.id }
    .map { i -> val o = opened[i.id] ?: 0; val c = i.modified ?: 0; Card(i, maxOf(o, c), o > c) }.filter { it.at > 0 }.sortedByDescending { it.at }.take(most)
internal fun formatSize(bytes: Long): String {
    if (bytes < 1000) return if (bytes == 1L) "1 byte" else "$bytes bytes"
    var n = bytes.toDouble()
    var unit = -1
    while (unit < 0 || n >= 999.5 && unit < 3) { n /= 1000; unit++ }
    return (if (n < 9.95) "%.1f".format(n).removeSuffix(".0").removeSuffix(",0") else "%.0f".format(n)) + " " + listOf("KB", "MB", "GB", "TB")[unit]
}
/** For the cache of this app, where another app opens it. The person sees the real name elsewhere. */
internal fun localName(name: String): String = name.map { if (it.code < 32 || it in "/\\:*?\"<>|") '_' else it }.joinToString("").trim('.', ' ').takeLast(120).ifEmpty { "file" }

/** So many things leave the trash at the same time. */
private const val AT_ONCE = 6

/** Does one thing for each of them, several at once, the first one alone. After a problem nothing new is begun;
 *  what is under way is finished, also when the person cancels. Returns the problem. */
internal suspend fun <T> forMany(all: List<T>, action: suspend (T) -> Unit, done: (T) -> Unit): DriveFailure? {
    val waiting = ArrayDeque(all)
    var problem: DriveFailure? = null
    suspend fun next() {
        val one = waiting.removeFirst()
        try { withContext(NonCancellable) { action(one) }; done(one) }
        catch (e: DriveFailure) { if (problem == null || e.code == "session") problem = e }
    }
    if (waiting.isNotEmpty()) next()
    coroutineScope { repeat(AT_ONCE) { launch { while (isActive && waiting.isNotEmpty() && problem == null) next() } } }
    return problem
}
