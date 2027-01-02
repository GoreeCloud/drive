// SPDX-License-Identifier: Apache-2.0
package com.goreecloud.drive

import android.text.format.DateUtils
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.items
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.TextAutoSize
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.goreecloud.ui.material3.GoreeExpressiveBottomSheet
import com.goreecloud.ui.material3.GoreeExpressiveSwitch
import java.time.LocalDate
import java.time.ZoneId
import java.time.format.DateTimeFormatter

// Menu, Media, files as tiles, and the sheet for layout and order. ---------------------------

// Menu ----------------------------------------------------------------------------------

@Composable internal fun MenuPage(model: DriveModel, bottom: Dp, settings: () -> Unit) = Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).testTag("menu").padding(start = 20.dp, end = 20.dp, top = 20.dp, bottom = bottom + 24.dp), horizontalAlignment = Alignment.CenterHorizontally) {
    val scheme = MaterialTheme.colorScheme
    Column(Modifier.widthIn(max = 560.dp)) {
        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
            Initial(model.person, 68.dp)
            Column(Modifier.padding(start = 16.dp)) {
                Text(model.person.ifBlank { "Your Drive" }, Modifier.semantics { heading() }, style = MaterialTheme.typography.headlineSmall, fontWeight = FontWeight.Bold, maxLines = 2, overflow = TextOverflow.Ellipsis)
                Text(model.choices.server, color = scheme.onSurfaceVariant, maxLines = 1, overflow = TextOverflow.Ellipsis)
            }
        }
        model.home?.takeIf { it.used != null }?.let { h ->
            val total = h.total; val used = h.used ?: 0
            Column(Modifier.padding(top = 22.dp).fillMaxWidth().clip(RoundedCornerShape(24.dp)).background(scheme.primaryContainer.copy(alpha = .5f)).padding(18.dp)) {
                Row(Modifier.fillMaxWidth(), Arrangement.spacedBy(12.dp)) {
                    Text(formatSize(used) + (total?.let { " of ${formatSize(it)} used" } ?: " used"), Modifier.weight(1f), fontWeight = FontWeight.SemiBold)
                    if (total != null) Text(formatSize((total - used).coerceAtLeast(0)) + " free", color = scheme.onSurfaceVariant)
                }
                if (total != null && total > 0) LinearProgressIndicator({ (used.toFloat() / total).coerceIn(0f, 1f) }, Modifier.fillMaxWidth().padding(top = 12.dp).height(10.dp), drawStopIndicator = {})
            }
        }
        Column(Modifier.padding(top = 18.dp).fillMaxWidth().clip(RoundedCornerShape(24.dp)).border(1.dp, scheme.outlineVariant, RoundedCornerShape(24.dp))) {
            Entry(Glyph.clock, "Recent", "Opened and changed lately") { model.also(Tab.Recent) }
            HorizontalDivider(color = scheme.outlineVariant)
            Entry(Glyph.users, "Shared", "What others share with you") { model.also(Tab.Shared) }
            HorizontalDivider(color = scheme.outlineVariant)
            Entry(Glyph.sync, "Syncing", syncNote(model.flow)) { model.also(Tab.Syncing) }
            HorizontalDivider(color = scheme.outlineVariant)
            Entry(Glyph.gear, "Settings", "Trash, screenshots, help and more", settings)
        }
    }
}
@Composable private fun Entry(glyph: ImageVector, title: String, note: String, act: () -> Unit) = Row(Modifier.fillMaxWidth().clickable(role = Role.Button, onClick = act).heightIn(min = 76.dp).padding(horizontal = 16.dp, vertical = 10.dp), verticalAlignment = Alignment.CenterVertically) {
    Puck(glyph)
    Column(Modifier.weight(1f).padding(horizontal = 16.dp)) { Text(title, fontWeight = FontWeight.SemiBold, fontSize = 17.sp); Text(note, color = MaterialTheme.colorScheme.onSurfaceVariant, style = MaterialTheme.typography.bodyMedium) }
    Sign(Glyph.next, 18.dp, MaterialTheme.colorScheme.onSurfaceVariant)
}
@Composable internal fun Puck(glyph: ImageVector) = Box(Modifier.size(46.dp).background(MaterialTheme.colorScheme.primaryContainer, RoundedCornerShape(16.dp)), Alignment.Center) { Sign(glyph, 25.dp, MaterialTheme.colorScheme.onPrimaryContainer) }
/** The first letter of a name, until there is a photo. */
@Composable internal fun Initial(name: String, size: Dp) = Box(Modifier.size(size).background(MaterialTheme.colorScheme.primary, CircleShape), Alignment.Center) {
    val letter = name.trim().take(1).uppercase(); val on = MaterialTheme.colorScheme.onPrimary
    if (letter.isEmpty()) Sign(Glyph.user, size / 2, on) else Text(letter, color = on, fontWeight = FontWeight.Bold, fontSize = (size.value * .42f).sp)
}

// Media ---------------------------------------------------------------------------------

internal enum class MediaPart(val label: String) { Timeline("Timeline"), Photos("Photos"), Albums("Albums"), Videos("Videos"), Audio("Audio") }

@Composable internal fun MediaPage(model: DriveModel, bottom: Dp, menu: (Item) -> Unit, blank: @Composable (ImageVector, String, String) -> Unit) = Column(Modifier.fillMaxSize()) {
    val lists = model.media ?: return@Column
    Row(Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()).padding(horizontal = 12.dp, vertical = 10.dp).selectableGroup(), Arrangement.spacedBy(2.dp)) {
        for (p in MediaPart.entries) {
            val on = p == model.mediaPart; val scheme = MaterialTheme.colorScheme
            Box(Modifier.heightIn(min = 48.dp).clip(RoundedCornerShape(24.dp)).background(if (on) scheme.primaryContainer else Color.Transparent).selectable(on, role = Role.Tab) { model.mediaPart = p }.padding(horizontal = 10.dp), Alignment.Center) {
                Text(p.label, color = if (on) scheme.onPrimaryContainer else scheme.onSurface, style = MaterialTheme.typography.bodyMedium, fontWeight = FontWeight.SemiBold, fontSize = 15.sp, letterSpacing = 0.sp, maxLines = 1)
            }
        }
    }
    val space = PaddingValues(start = 14.dp, end = 14.dp, bottom = bottom)
    BoxWithConstraints(Modifier.fillMaxSize()) {
        val columns = (maxWidth / 128.dp).toInt().coerceIn(3, 9)
        key(model.mediaPart) { when (model.mediaPart) {
            MediaPart.Timeline -> if (lists.seen.isEmpty()) blank(Glyph.image, "No photos or videos yet", Tab.Media.hint) else {
                val spans = remember(lists) { byTime(lists.seen) }
                LazyColumn(Modifier.fillMaxSize().testTag("timeline"), contentPadding = space) {
                    for (span in spans) {
                        item(span.key) { Row(Modifier.fillMaxWidth().padding(start = 4.dp, end = 4.dp, top = 14.dp, bottom = 8.dp), verticalAlignment = Alignment.Bottom) {
                            Text(spanTitle(span), Modifier.weight(1f).semantics { heading() }, style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.Bold, fontSize = 19.sp)
                            Text(counted(span.items), color = MaterialTheme.colorScheme.onSurfaceVariant, style = MaterialTheme.typography.bodyMedium)
                        } }
                        // The first three of a group: a large one with two beside it.
                        val first = if (columns == 3 && span.items.size >= 3) 3 else 0
                        if (first == 3) item(span.key + " first") { Row(Modifier.fillMaxWidth().aspectRatio(1.52f).padding(bottom = 4.dp), Arrangement.spacedBy(4.dp)) {
                            Shot(model, span.items[0], 720, Modifier.weight(2f).fillMaxHeight(), menu)
                            Column(Modifier.weight(1f).fillMaxHeight(), Arrangement.spacedBy(4.dp)) { for (i in 1..2) Shot(model, span.items[i], 320, Modifier.weight(1f).fillMaxWidth(), menu) }
                        } }
                        items(span.items.drop(first).chunked(columns), { it[0].id }) { row -> Shots(model, row, columns, menu) }
                    }
                    if (lists.more) item("more") { Text("Only the newest 500 of each kind are shown.", Modifier.padding(16.dp), color = MaterialTheme.colorScheme.onSurfaceVariant) }
                }
            }
            MediaPart.Photos -> lists.seen.filter { fileType(it.name, false) == FileType.Image }.let { all -> if (all.isEmpty()) blank(Glyph.image, "No photos yet", Tab.Media.hint) else
                LazyColumn(Modifier.fillMaxSize().testTag("photos"), contentPadding = space) { items(all.chunked(columns), { it[0].id }) { row -> Shots(model, row, columns, menu) } } }
            MediaPart.Albums -> if (lists.albums.isEmpty()) blank(Glyph.album, "No albums yet", "Every folder with photos or videos is an album.") else
                LazyVerticalGrid(GridCells.Adaptive(156.dp), Modifier.fillMaxSize().testTag("albums"), contentPadding = PaddingValues(start = 18.dp, end = 18.dp, top = 6.dp, bottom = bottom), horizontalArrangement = Arrangement.spacedBy(14.dp), verticalArrangement = Arrangement.spacedBy(18.dp)) {
                    items(lists.albums, { it.space + it.path }) { AlbumTile(model, it) }
                }
            MediaPart.Videos -> lists.seen.filter { fileType(it.name, false) == FileType.Video }.let { all -> if (all.isEmpty()) blank(Glyph.video, "No videos yet", Tab.Media.hint) else
                LazyVerticalGrid(GridCells.Adaptive(156.dp), Modifier.fillMaxSize().testTag("videos"), contentPadding = PaddingValues(start = 18.dp, end = 18.dp, top = 6.dp, bottom = bottom), horizontalArrangement = Arrangement.spacedBy(14.dp), verticalArrangement = Arrangement.spacedBy(14.dp)) {
                    items(all, { it.id }) { Tile(model, it, listOfNotNull(it.size?.let(::formatSize), it.modified?.let(::shortDate)).joinToString("  ·  "), onHold = { menu(it) }, onMore = { menu(it) }) { model.open(it) } }
                } }
            MediaPart.Audio -> if (lists.audio.isEmpty()) blank(Glyph.audio, "No music or recordings yet", Tab.Media.hint) else
                LazyColumn(Modifier.fillMaxSize().testTag("audio"), contentPadding = PaddingValues(start = 8.dp, end = 8.dp, bottom = bottom)) { items(lists.audio, { it.id }) { AudioLine(model, it, menu) } }
        } }
    }
}
@Composable private fun Shots(model: DriveModel, row: List<Item>, columns: Int, menu: (Item) -> Unit) = Row(Modifier.fillMaxWidth().padding(bottom = 4.dp), Arrangement.spacedBy(4.dp)) {
    for (i in row) Shot(model, i, 320, Modifier.weight(1f).aspectRatio(1f), menu)
    if (row.size < columns) Spacer(Modifier.weight((columns - row.size).toFloat()))
}
@Composable private fun Shot(model: DriveModel, item: Item, pixels: Int, modifier: Modifier, menu: (Item) -> Unit) =
    Box(modifier.clip(RoundedCornerShape(12.dp)).combinedClickable(onLongClickLabel = "Show actions", onLongClick = { menu(item) }, role = Role.Button) { model.open(item) }.semantics { contentDescription = item.name }) {
        Preview(model, item, pixels, 44.dp)
        model.badge(item).let { if (it.state != State.Drive) BadgePuck(it, Modifier.align(Alignment.TopEnd).padding(6.dp), 24.dp) }
    }
/** A small picture, or the icon of the kind of file while there is none. */
@Composable private fun Preview(model: DriveModel, item: Item, pixels: Int, icon: Dp, modifier: Modifier = Modifier) {
    val picture by produceState<ImageBitmap?>(null, item.id, item.modified) { value = if (hasPicture(item)) model.picture(item, pixels)?.asImageBitmap() else null }
    Box(modifier.fillMaxSize().background(MaterialTheme.colorScheme.primaryContainer.copy(alpha = .34f)), Alignment.Center) {
        picture?.let { Image(it, null, Modifier.fillMaxSize(), contentScale = ContentScale.Crop) }
            ?: if (item.kind == Kind.Folder) FolderIcon(model.looks[item.id] ?: FolderLook.NONE, icon * 1.16f, name = item.name) else FileIcon(fileType(item.name, false), icon)
    }
}
@Composable private fun spanTitle(span: Span): String {
    val today = LocalDate.now(ZoneId.systemDefault())
    return when (span.day) {
        null -> span.month.format(DateTimeFormatter.ofPattern("LLLL yyyy"))
        today -> "Today"; today.minusDays(1) -> "Yesterday"
        else -> DateUtils.formatDateTime(LocalContext.current, span.day.atTime(12, 0).atZone(ZoneId.systemDefault()).toInstant().toEpochMilli(), DateUtils.FORMAT_SHOW_WEEKDAY or DateUtils.FORMAT_SHOW_DATE or DateUtils.FORMAT_NO_YEAR)
    }
}
private fun counted(items: List<Item>): String {
    val videos = items.count { fileType(it.name, false) == FileType.Video }; val photos = items.size - videos
    return listOfNotNull(photos.takeIf { it > 0 }?.let { if (it == 1) "1 photo" else "$it photos" }, videos.takeIf { it > 0 }?.let { if (it == 1) "1 video" else "$it videos" }).joinToString(", ")
}
@Composable private fun AlbumTile(model: DriveModel, album: Album) = Column(Modifier.fillMaxWidth().clip(RoundedCornerShape(22.dp)).clickable(role = Role.Button) { model.openAlbum(album) }) {
    val covers = album.covers
    Row(Modifier.fillMaxWidth().height(150.dp).clip(RoundedCornerShape(22.dp)), Arrangement.spacedBy(3.dp)) {
        Preview(model, covers[0], 480, 56.dp, Modifier.weight(if (covers.size >= 3) 2f else 1f))
        if (covers.size >= 3) Column(Modifier.weight(1f).fillMaxHeight(), Arrangement.spacedBy(3.dp)) { for (i in 1..2) Box(Modifier.weight(1f)) { Preview(model, covers[i], 240, 32.dp) } }
    }
    Text(album.name, Modifier.padding(start = 4.dp, top = 9.dp), fontWeight = FontWeight.SemiBold, maxLines = 1, overflow = TextOverflow.Ellipsis)
    Text(counted(album.items), Modifier.padding(start = 4.dp, bottom = 6.dp), color = MaterialTheme.colorScheme.onSurfaceVariant, style = MaterialTheme.typography.bodyMedium)
}
@Composable private fun AudioLine(model: DriveModel, item: Item, menu: (Item) -> Unit) = Row(Modifier.fillMaxWidth().clip(RoundedCornerShape(16.dp)).combinedClickable(onLongClickLabel = "Show actions", onLongClick = { menu(item) }, role = Role.Button) { model.open(item) }.heightIn(min = 68.dp).padding(start = 12.dp, top = 6.dp, bottom = 6.dp), verticalAlignment = Alignment.CenterVertically) {
    Cover(item.name, item.path.orEmpty(), 50.dp)
    Column(Modifier.weight(1f).padding(start = 14.dp)) {
        Text(item.name.substringBeforeLast('.'), color = if (model.player.now?.id == item.id) MaterialTheme.colorScheme.primary else Color.Unspecified, fontWeight = FontWeight.SemiBold, maxLines = 2, overflow = TextOverflow.Ellipsis)
        StateLine(model.badge(item), listOfNotNull(item.path?.lastOrNull(), item.size?.let(::formatSize)).joinToString("  ·  "))
    }
    IconButton({ menu(item) }) { Sign(Glyph.more, label = "Actions for ${item.name}") }
}

/** Behind things that can be chosen: a touch of the color of Drive. */
@Composable internal fun quietFill() = MaterialTheme.colorScheme.primaryContainer.copy(alpha = .38f)

// Tiles ---------------------------------------------------------------------------------

/** chosen: null while nothing is being chosen. */
@Composable internal fun Tile(model: DriveModel, item: Item, note: String, large: Boolean = false, chosen: Boolean? = null, onHold: () -> Unit, onMore: () -> Unit, onOpen: () -> Unit) {
    val scheme = MaterialTheme.colorScheme; val shape = RoundedCornerShape(22.dp)
    Column(Modifier.fillMaxWidth().clip(shape).combinedClickable(item.kind != Kind.Other, onLongClickLabel = "Choose", onLongClick = onHold, onClick = onOpen).semantics { if (chosen != null) stateDescription = if (chosen) "Chosen" else "Not chosen" }) {
        Box(Modifier.fillMaxWidth().then(if (large) Modifier.aspectRatio(1.6f) else Modifier.height(118.dp)).clip(shape).then(if (chosen == true) Modifier.border(3.dp, scheme.primary, shape) else Modifier)) {
            Preview(model, item, if (large) 960 else 400, if (large) 104.dp else 72.dp)
            if (chosen != null) Ring(chosen, Modifier.align(Alignment.TopStart).padding(9.dp))
            Row(Modifier.align(Alignment.TopEnd).padding(9.dp), Arrangement.spacedBy(6.dp)) {
                if (item.starred) Box(Modifier.size(30.dp).background(scheme.surface, CircleShape), Alignment.Center) { Sign(Glyph.starred, 18.dp, scheme.primary, "Starred") }
                if (item.kind != Kind.Other) BadgePuck(model.badge(item))
            }
        }
        Row(Modifier.fillMaxWidth().padding(start = 4.dp), verticalAlignment = Alignment.CenterVertically) {
            Column(Modifier.weight(1f).padding(vertical = 6.dp)) {
                Text(item.name, fontWeight = FontWeight.SemiBold, maxLines = 1, overflow = TextOverflow.MiddleEllipsis)
                if (note.isNotEmpty()) Text(note, color = scheme.onSurfaceVariant, style = MaterialTheme.typography.bodySmall, maxLines = 1, overflow = TextOverflow.Ellipsis)
            }
            if (chosen == null && item.kind != Kind.Other) IconButton(onMore) { Sign(Glyph.more, 22.dp, label = "Actions for ${item.name}") }
        }
    }
}
@Composable internal fun Ring(on: Boolean, modifier: Modifier = Modifier) = MaterialTheme.colorScheme.let { scheme ->
    Box(modifier.size(28.dp).background(if (on) scheme.primary else scheme.surface, CircleShape).then(if (on) Modifier else Modifier.border(2.dp, scheme.onSurfaceVariant, CircleShape)), Alignment.Center) { if (on) Sign(Glyph.check, 17.dp, scheme.onPrimary) }
}

// What is done with everything that is chosen --------------------------------------------

internal class Deed(val glyph: ImageVector, val label: String, val act: () -> Unit)
@Composable internal fun DeedBar(deeds: List<Deed>, modifier: Modifier) = Surface(modifier.widthIn(max = 560.dp).fillMaxWidth(), RoundedCornerShape(34.dp), MaterialTheme.colorScheme.surfaceContainerHigh, shadowElevation = 8.dp) {
    Row(Modifier.heightIn(min = 84.dp).padding(horizontal = 6.dp, vertical = 5.dp), verticalAlignment = Alignment.CenterVertically) {
        for (d in deeds) Column(Modifier.weight(1f).clip(RoundedCornerShape(26.dp)).clickable(role = Role.Button, onClick = d.act).heightIn(min = 60.dp).padding(vertical = 7.dp), Arrangement.Center, Alignment.CenterHorizontally) {
            Sign(d.glyph, 25.dp); Text(d.label, Modifier.padding(start = 4.dp, end = 4.dp, top = 3.dp), style = MaterialTheme.typography.labelMedium, letterSpacing = 0.sp, fontWeight = FontWeight.SemiBold, textAlign = TextAlign.Center, maxLines = 1, softWrap = false, autoSize = TextAutoSize.StepBased(9.sp, 12.5.sp))
        }
    }
}

// Layout and order ------------------------------------------------------------------------

@Composable internal fun ViewSheet(model: DriveModel, close: () -> Unit) = GoreeExpressiveBottomSheet(if (model.canSort || model.found != null) "View and order" else "View", "Close", close) {
    val now = model.sorting
    Column(Modifier.verticalScroll(rememberScrollState())) {
        Row(Modifier.fillMaxWidth().padding(top = 4.dp, bottom = 12.dp).selectableGroup(), Arrangement.spacedBy(10.dp)) { for (v in View.entries) ViewChoice(v, v == model.view, Modifier.weight(1f)) { model.seeAs(v) } }
        if (model.canSort || model.found != null) {
            Column(Modifier.selectableGroup()) { for (o in ORDERS) Way(o.label, now.way, o == now.order) { model.sortBy(now.copy(order = o)) } }
            HorizontalDivider(Modifier.padding(vertical = 8.dp))
            GoreeExpressiveSwitch("Other way round", now.turn, { model.sortBy(now.copy(turn = it)) })
            GoreeExpressiveSwitch("Folders first", now.foldersFirst, { model.sortBy(now.copy(foldersFirst = it)) })
            if (model.place.space != null && model.found == null) GoreeExpressiveSwitch("Only for this folder", model.onlyHere, { model.sortBy(now, it) })
        }
        Spacer(Modifier.height(12.dp).navigationBarsPadding())
    }
}
@Composable private fun ViewChoice(view: View, on: Boolean, modifier: Modifier, choose: () -> Unit) = Column(modifier.clip(RoundedCornerShape(18.dp)).selectable(on, role = Role.RadioButton, onClick = choose), horizontalAlignment = Alignment.CenterHorizontally) {
    val scheme = MaterialTheme.colorScheme; val shape = RoundedCornerShape(18.dp); val ink = scheme.primary; val soft = scheme.onSurfaceVariant
    androidx.compose.foundation.Canvas(Modifier.fillMaxWidth().height(84.dp).clip(shape).background(if (on) scheme.primaryContainer else quietFill()).then(if (on) Modifier.border(3.dp, ink, shape) else Modifier).padding(12.dp)) {
        val s = size.height / 60; val left = (size.width - 60 * s) / 2
        fun block(x: Float, y: Float, w: Float, h: Float, r: Float, c: Color) = drawRoundRect(c, androidx.compose.ui.geometry.Offset(left + x * s, y * s), androidx.compose.ui.geometry.Size(w * s, h * s), androidx.compose.ui.geometry.CornerRadius(r * s))
        when (view) {
            View.List -> for (y in listOf(4f, 24f, 44f)) { block(2f, y, 12f, 12f, 3f, ink); block(20f, y + 4, 36f, 4f, 2f, soft) }
            View.Compact -> for (y in listOf(2f, 14f, 26f, 38f, 50f)) { block(2f, y, 8f, 8f, 3f, ink); block(20f, y + 2, 36f, 4f, 2f, soft) }
            View.Tiles -> for (x in listOf(4f, 32f)) for (y in listOf(4f, 32f)) block(x, y, 24f, 24f, 6f, ink)
            View.Large -> { block(3f, 3f, 54f, 40f, 8f, ink); block(3f, 49f, 34f, 5f, 2.5f, soft) }
        }
    }
    Text(view.label, Modifier.padding(top = 7.dp, bottom = 4.dp), style = MaterialTheme.typography.bodyMedium, fontWeight = FontWeight.SemiBold, maxLines = 1, autoSize = TextAutoSize.StepBased(10.sp, 14.sp))
}
