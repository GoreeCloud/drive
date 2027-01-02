// SPDX-License-Identifier: Apache-2.0
package com.goreecloud.drive

import android.text.format.DateUtils
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.goreecloud.ui.material3.GoreeExpressiveBottomSheet
import com.goreecloud.ui.material3.GoreeExpressiveButton
import com.goreecloud.ui.material3.GoreeExpressiveSwitch

// The dashboard, and the sheets for the order, the filter and the pinned folders. ------------

@Composable private fun Part(text: String, more: String? = null, act: () -> Unit = {}) = Row(Modifier.fillMaxWidth().padding(start = 20.dp, end = 8.dp, top = 20.dp, bottom = 4.dp).heightIn(min = 48.dp), verticalAlignment = Alignment.CenterVertically) {
    Text(text, Modifier.weight(1f).semantics { heading() }, style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.Bold)
    if (more != null) TextButton(act) { Text(more, fontWeight = FontWeight.SemiBold) }
}
/** Today with the time, otherwise the day. */
@Composable private fun moment(at: Long): String {
    val context = LocalContext.current
    return if (DateUtils.isToday(at)) "today, " + DateUtils.formatDateTime(context, at, DateUtils.FORMAT_SHOW_TIME)
        else if (DateUtils.isToday(at + DateUtils.DAY_IN_MILLIS)) "yesterday" else DateUtils.formatDateTime(context, at, DateUtils.FORMAT_SHOW_DATE or DateUtils.FORMAT_ABBREV_MONTH)
}
@Composable internal fun Dashboard(model: DriveModel, bottom: androidx.compose.ui.unit.Dp, choose: () -> Unit, menu: (Item) -> Unit, line: @Composable (Item) -> Unit) {
    val dash = model.dash ?: return
    Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).testTag("dashboard").padding(bottom = bottom)) {
        if (dash.cards.isNotEmpty()) {
            Part("Pick up where you left off")
            Row(Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()).padding(horizontal = 20.dp, vertical = 4.dp), Arrangement.spacedBy(12.dp)) { for (card in dash.cards) Recent(model, card, menu) }
        }
        Part("Pinned folders", if (dash.pins == null) null else "Choose", choose)
        when {
            dash.pins == null -> Note("They could not be read. Pull down to try again.")
            dash.pins.isEmpty() -> Note("Folders you need often can be here, one tap away.")
            else -> Row(Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()).padding(horizontal = 12.dp), Arrangement.spacedBy(4.dp)) {
                // With large text the names need more room, so that no word is cut.
                val wide = 92.dp * LocalDensity.current.fontScale.coerceIn(1f, 2f)
                for (f in dash.pins) Column(Modifier.width(wide).clip(RoundedCornerShape(16.dp)).combinedClickable(onLongClickLabel = "Show actions", onLongClick = { menu(f) }, role = Role.Button) { model.enter(f) }.padding(8.dp)) {
                    FolderIcon(model.looks[f.id] ?: FolderLook.NONE, 64.dp)
                    Text(f.name, Modifier.padding(start = 6.dp, top = 4.dp), fontWeight = FontWeight.SemiBold, maxLines = 2, overflow = TextOverflow.Ellipsis)
                }
            }
        }
        if (dash.lately.isNotEmpty()) {
            Part("Changed lately")
            Column(Modifier.padding(horizontal = 8.dp)) { for (i in dash.lately) line(i) }
        }
        if (dash.cards.isEmpty()) Note(Tab.Dashboard.hint)
    }
}
@Composable private fun Note(text: String) = Text(text, Modifier.padding(horizontal = 20.dp, vertical = 4.dp), color = MaterialTheme.colorScheme.onSurfaceVariant)
@Composable private fun Recent(model: DriveModel, card: Card, menu: (Item) -> Unit) {
    val item = card.item; val type = fileType(item.name, false); val scheme = MaterialTheme.colorScheme; val shape = RoundedCornerShape(24.dp)
    val picture by produceState<androidx.compose.ui.graphics.ImageBitmap?>(null, item.id, item.modified) { value = if (hasPicture(item)) model.picture(item, 720)?.asImageBitmap() else null }
    Column(Modifier.width(262.dp).clip(shape).background(scheme.surface).border(1.dp, scheme.outlineVariant, shape).combinedClickable(onLongClickLabel = "Show actions", onLongClick = { menu(item) }, role = Role.Button) { model.open(item) }) {
        Box(Modifier.fillMaxWidth().height(132.dp).background(scheme.primaryContainer.copy(alpha = .5f)), Alignment.Center) {
            picture?.let { Image(it, null, Modifier.fillMaxSize(), contentScale = ContentScale.Crop) } ?: FileIcon(type, 64.dp)
        }
        Row(Modifier.padding(horizontal = 14.dp, vertical = 12.dp), verticalAlignment = Alignment.CenterVertically) {
            FileIcon(type, 32.dp)
            Column(Modifier.padding(start = 12.dp)) {
                Text(item.name, fontWeight = FontWeight.SemiBold, maxLines = 1, overflow = TextOverflow.MiddleEllipsis)
                Text((if (card.opened) "Opened " else "Changed ") + moment(card.at), style = MaterialTheme.typography.bodySmall, color = scheme.onSurfaceVariant, maxLines = 1, overflow = TextOverflow.Ellipsis)
            }
        }
    }
}

@Composable private fun Way(label: String, note: String, on: Boolean, choose: () -> Unit) = Row(Modifier.fillMaxWidth().clip(RoundedCornerShape(14.dp))
    .background(if (on) MaterialTheme.colorScheme.primaryContainer.copy(alpha = .6f) else androidx.compose.ui.graphics.Color.Transparent).selectable(on, role = Role.RadioButton, onClick = choose).heightIn(min = 48.dp).padding(horizontal = 12.dp), verticalAlignment = Alignment.CenterVertically) {
    if (on) Sign(Glyph.check, 20.dp, MaterialTheme.colorScheme.primary) else Spacer(Modifier.size(20.dp))
    Text(label, Modifier.weight(1f).padding(start = 12.dp), fontWeight = if (on) FontWeight.SemiBold else FontWeight.Medium)
    if (on && note.isNotEmpty()) Text(note, style = MaterialTheme.typography.bodyMedium)
}
@Composable internal fun SortSheet(model: DriveModel, close: () -> Unit) = GoreeExpressiveBottomSheet("Sort", "Close", close) {
    val now = model.sorting
    Column(Modifier.verticalScroll(rememberScrollState())) {
        Column(Modifier.selectableGroup()) { for (o in ORDERS) Way(o.label, now.way, o == now.order) { model.sortBy(now.copy(order = o)) } }
        HorizontalDivider(Modifier.padding(vertical = 8.dp))
        GoreeExpressiveSwitch("Other way round", now.turn, { model.sortBy(now.copy(turn = it)) })
        GoreeExpressiveSwitch("Folders first", now.foldersFirst, { model.sortBy(now.copy(foldersFirst = it)) })
        if (model.place.space != null && model.found == null) GoreeExpressiveSwitch("Only for this folder", model.onlyHere, { model.sortBy(now, it) })
        Spacer(Modifier.height(12.dp).navigationBarsPadding())
    }
}
@Composable internal fun FilterSheet(model: DriveModel, close: () -> Unit) = GoreeExpressiveBottomSheet("Show", "Close", close) {
    Column(Modifier.verticalScroll(rememberScrollState()).selectableGroup()) {
        for (s in Show.entries) Way(s.label, "", s == model.show) { model.show = s; close() }
        Spacer(Modifier.height(12.dp).navigationBarsPadding())
    }
}
@Composable internal fun PinsSheet(model: DriveModel, close: () -> Unit) = GoreeExpressiveBottomSheet("Pinned folders", "Close", close) {
    val list = model.topFolders
    var chosen by remember { mutableStateOf(model.dash?.pins.orEmpty().map { it.id }) }
    when {
        list == null -> Box(Modifier.fillMaxWidth().height(160.dp), Alignment.Center) { CircularProgressIndicator(Modifier.semantics { contentDescription = "Loading" }) }
        list.isEmpty() -> Text("There are no folders in My files yet, or they could not be read.", Modifier.padding(bottom = 24.dp).navigationBarsPadding())
        else -> Column {
            LazyColumn(Modifier.weight(1f, false)) {
                items(list, { it.id }) { f ->
                    val on = f.id in chosen
                    Row(Modifier.fillMaxWidth().clip(RoundedCornerShape(14.dp)).toggleable(on, role = Role.Checkbox) { chosen = if (it) chosen + f.id else chosen - f.id }.heightIn(min = 56.dp).padding(horizontal = 8.dp), verticalAlignment = Alignment.CenterVertically) {
                        FolderIcon(model.looks[f.id] ?: FolderLook.NONE, 34.dp)
                        Text(f.name, Modifier.weight(1f).padding(horizontal = 14.dp), fontWeight = FontWeight.Medium, maxLines = 2, overflow = TextOverflow.Ellipsis)
                        Checkbox(on, null)
                    }
                }
            }
            if (chosen.size > MAX_PINS) Text("At most $MAX_PINS folders can be pinned.", color = MaterialTheme.colorScheme.error)
            GoreeExpressiveButton("Save", { close(); model.savePins(chosen) }, Modifier.fillMaxWidth().padding(vertical = 12.dp).navigationBarsPadding(), enabled = chosen.size <= MAX_PINS && model.working.isEmpty())
        }
    }
}
