// SPDX-License-Identifier: Apache-2.0
package com.goreecloud.drive

import android.content.Context
import android.text.format.DateUtils
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.goreecloud.ui.material3.GoreeButtonVariant
import com.goreecloud.ui.material3.GoreeExpressiveButton
import java.util.Calendar

/** "December 2", with the year if it is another one. */
internal fun dayText(context: Context, time: Long): String = DateUtils.formatDateTime(context, time,
    DateUtils.FORMAT_SHOW_DATE or if (sameYear(time)) DateUtils.FORMAT_NO_YEAR else DateUtils.FORMAT_SHOW_YEAR)
private fun sameYear(time: Long) = Calendar.getInstance().apply { timeInMillis = time }.get(Calendar.YEAR) == Calendar.getInstance().get(Calendar.YEAR)
internal fun whenText(context: Context, time: Long): String =
    (if (DateUtils.isToday(time)) "Today" else if (DateUtils.isToday(time + DateUtils.DAY_IN_MILLIS)) "Yesterday" else dayText(context, time)) + ", " + DateUtils.formatDateTime(context, time, DateUtils.FORMAT_SHOW_TIME)

private val TONES = listOf(0xFF8A4B16, 0xFF5B4BB5, 0xFF1D6B3C, 0xFFA02A5C, 0xFF2B5AA8, 0xFF66560A).map { Color(it) }
/** Decoration: the names are always written beside or below. */
@Composable internal fun Face(mark: Mark, me: String, size: Dp) = Box(Modifier.size(size).border(2.dp, MaterialTheme.colorScheme.surface, CircleShape).padding(1.dp)
    .background(if (mark.you) Color(0xFF00697A) else TONES[tone(mark.id)], CircleShape).clearAndSetSemantics { }, Alignment.Center) {
    Text(initials(if (mark.you) me.ifBlank { "You" } else mark.name), color = Color.White, fontWeight = FontWeight.Bold, fontSize = with(androidx.compose.ui.platform.LocalDensity.current) { (size * .36f).toSp() }, maxLines = 1)
}
@Composable private fun Faces(marks: List<Mark>, me: String, size: Dp) = Row(horizontalArrangement = Arrangement.spacedBy((-5).dp)) { marks.take(3).forEach { Face(it, me, size) } }
@Composable internal fun Rule() = HorizontalDivider(color = MaterialTheme.colorScheme.outlineVariant)
@Composable internal fun Big(text: String, modifier: Modifier = Modifier) = Text(text, modifier.semantics { heading() }, style = MaterialTheme.typography.headlineSmall, fontSize = 27.sp, lineHeight = 34.sp, fontWeight = FontWeight.Bold)
@Composable internal fun Soft(text: String, modifier: Modifier = Modifier) = Text(text, modifier, style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)

/** A page over the list, about one item. */
@Composable internal fun DetailsPage(model: DriveModel, doors: Doors, item: Item, more: () -> Unit) {
    // "facts", "reasons", "share" or "versions"; from: where sharing was opened.
    var page by rememberSaveable(item.id) { mutableStateOf(model.detailsAt) }
    // Empty: straight from the list, and back to it.
    var from by rememberSaveable(item.id) { mutableStateOf(if (model.detailsAt == "facts") "facts" else "") }
    val share = { from = page; page = "share" }
    var stopping by remember { mutableStateOf<Pair<Reach, Way>?>(null) }
    val close = { model.closeDetails() }
    val back = { if (page == "facts" || from.isEmpty()) close() else page = if (page == "share") from else "facts" }
    BackHandler { back() }
    Surface(Modifier.fillMaxSize().testTag("details"), color = MaterialTheme.colorScheme.surface) {
        Box(Modifier.fillMaxSize().safeDrawingPadding(), Alignment.TopCenter) {
            Column(Modifier.widthIn(max = 600.dp).fillMaxSize()) {
                Row(Modifier.fillMaxWidth().height(56.dp).padding(horizontal = 6.dp), verticalAlignment = Alignment.CenterVertically) {
                    IconButton(back) { Sign(Glyph.back, label = if (page == "facts" || from.isEmpty()) "Back to the files" else if (page == "share" && from == "reasons") "Back to who can open this" else "Back to details") }
                    Text(if (page != "facts") item.name else "", Modifier.weight(1f).padding(horizontal = 4.dp), fontWeight = FontWeight.SemiBold, fontSize = 17.sp, maxLines = 1, overflow = TextOverflow.MiddleEllipsis)
                    if (page == "facts") {
                        if (model.canStar(item)) IconButton({ model.star(item) }) { Sign(if (item.starred) Glyph.starred else Glyph.star, tint = if (item.starred) MaterialTheme.colorScheme.primary else LocalContentColor.current, label = if (item.starred) "Remove star" else "Star") }
                        IconButton(more) { Sign(Glyph.more, label = "Actions for ${item.name}") }
                    }
                }
                // Each of the two keeps its own place while the other is shown.
                val place = key(page) { rememberScrollState() }
                Column(Modifier.weight(1f).verticalScroll(place).padding(horizontal = 20.dp)) {
                    when (page) {
                        "reasons" -> Reasons(model, item, share) { person, way -> stopping = person to way }
                        "share" -> SharePage(model, listOf(item))
                        "versions" -> VersionsPage(model, doors, item)
                        else -> Facts(model, doors, item, { page = "versions" }, share) { page = "reasons" }
                    }
                    Spacer(Modifier.height(96.dp))
                }
            }
            Box(Modifier.align(Alignment.BottomCenter).padding(16.dp)) { Notice(model) }
        }
    }
    stopping?.let { (person, way) ->
        val end = { stopping = null }
        Confirm(if (person.kind == "link") "Delete the link?" else "${way.stop} with ${person.name}?", "After this, " + stopQuestion(person, way).replaceFirst(Regex("^The "), "the "),
            if (person.kind == "link") "Delete" else "Stop sharing", end, "Keep") { end(); model.stopSharing(item, person, way) }
    }
}
@Composable private fun Facts(model: DriveModel, doors: Doors, item: Item, versions: () -> Unit, share: () -> Unit, reasons: () -> Unit) {
    val context = LocalContext.current
    val type = fileType(item.name, item.kind == Kind.Folder)
    val picture by produceState<androidx.compose.ui.graphics.ImageBitmap?>(null, item.id, item.modified) { value = if (hasPicture(item)) model.picture(item, 720)?.asImageBitmap() else null }
    Box(Modifier.fillMaxWidth().aspectRatio(320f / 172).clip(RoundedCornerShape(16.dp)).background(MaterialTheme.colorScheme.primaryContainer.copy(alpha = .58f)), Alignment.Center) {
        picture?.let { Image(it, null, Modifier.fillMaxSize(), contentScale = ContentScale.Crop) } ?: if (type == FileType.Folder) FolderIcon(model.looks[item.id] ?: FolderLook.NONE, 110.dp, name = item.name) else FileIcon(type, 88.dp)
    }
    Big(item.name, Modifier.padding(top = 18.dp))
    model.whereIs(item)?.let { Soft("In " + it.joinToString(" / "), Modifier.padding(top = 2.dp)) }
    Row(Modifier.fillMaxWidth().padding(top = 16.dp), Arrangement.spacedBy(8.dp), Alignment.CenterVertically) {
        GoreeExpressiveButton("Open", { if (item.kind == Kind.Folder) { model.closeDetails(); model.enter(item, model.found != null) } else model.open(item) }, Modifier.weight(1f))
        if (model.canExplain(item)) GoreeExpressiveButton("Share", share, Modifier.weight(1f), GoreeButtonVariant.Tonal)
        if (item.kind == Kind.File) FilledTonalIconButton({ doors.save(item) }, Modifier.size(48.dp)) { Sign(Glyph.download, 21.dp, label = "Save to this phone") }
    }
    Spacer(Modifier.height(20.dp))
    if (model.canExplain(item)) {
        val access = model.access?.takeIf { it.item == item.id }
        Rule()
        Row(Modifier.fillMaxWidth().tip(Tip.Access, model::tipSeen).clip(RoundedCornerShape(8.dp)).clickable(role = Role.Button) { if (access == null && model.accessProblem.isNotEmpty()) model.explain(item) else reasons() }.heightIn(min = 72.dp).padding(vertical = 14.dp),
            verticalAlignment = Alignment.CenterVertically) {
            access?.let { a -> Faces((if (a.members == null) listOf(Mark("", "You", true)) else emptyList()) + a.others.map { Mark(it.id, it.name) }, model.person, 38.dp); Spacer(Modifier.width(14.dp)) }
            Column(Modifier.weight(1f).semantics { liveRegion = LiveRegionMode.Polite }) {
                Text(access?.title ?: "Who can open this", fontWeight = FontWeight.SemiBold, style = MaterialTheme.typography.bodyLarge)
                Soft(if (access == null) model.accessProblem.ifEmpty { "Loading…" } else if (access.others.isEmpty() && access.members == null) "You have not shared it" else "See who and why")
            }
            Sign(Glyph.next, 20.dp, MaterialTheme.colorScheme.onSurfaceVariant)
        }
        Rule()
        Spacer(Modifier.height(12.dp))
    }
    item.by?.let { Fact("Shared by", it) }
    item.modified?.let { Fact("Changed", whenText(context, it)) }
    if (item.kind == Kind.File && model.canListVersions(item)) {
        val v = model.versions
        if (v.isNullOrEmpty()) Fact("Versions", if (model.versionsFailed) "Could not be read" else if (v == null) "Loading…" else "No earlier ones")
        else Row(Modifier.fillMaxWidth().heightIn(min = 48.dp).clip(RoundedCornerShape(8.dp)).clickable(role = Role.Button, onClickLabel = "Show them", onClick = versions), verticalAlignment = Alignment.CenterVertically) {
            Text("Versions", Modifier.width(112.dp), color = MaterialTheme.colorScheme.onSurfaceVariant, style = MaterialTheme.typography.bodyLarge)
            Text(if (v.size == 1) "1 earlier one" else "${v.size} earlier ones", color = MaterialTheme.colorScheme.primary, fontWeight = FontWeight.SemiBold, textDecoration = androidx.compose.ui.text.style.TextDecoration.Underline, style = MaterialTheme.typography.bodyLarge)
        }
    }
    if (item.kind == Kind.File) item.size?.let { Fact("Size", formatSize(it)) }
}
@Composable private fun Fact(name: String, value: String) = Row(Modifier.fillMaxWidth().padding(vertical = 4.dp).semantics(mergeDescendants = true) { }) {
    Text(name, Modifier.width(112.dp), color = MaterialTheme.colorScheme.onSurfaceVariant, style = MaterialTheme.typography.bodyLarge)
    Text(value, Modifier.weight(1f), style = MaterialTheme.typography.bodyLarge)
}
@Composable private fun Reasons(model: DriveModel, item: Item, share: () -> Unit, stop: (Reach, Way) -> Unit) {
    val access = model.access?.takeIf { it.item == item.id }
    Big("Who can open this", Modifier.padding(top = 4.dp, bottom = 6.dp))
    if (access == null) {
        Soft(model.accessProblem.ifEmpty { "Loading…" }, Modifier.semantics { liveRegion = LiveRegionMode.Polite })
        if (model.accessProblem.isNotEmpty()) GoreeExpressiveButton("Try again", { model.explain(item) }, Modifier.padding(top = 16.dp), variant = GoreeButtonVariant.Tonal)
        return
    }
    val line = MaterialTheme.colorScheme.primary.copy(alpha = .34f)
    access.levels.forEachIndexed { i, level ->
        val depth = minOf(i, 4)
        Box(Modifier.fillMaxWidth()) {
            if (i > 0) Canvas(Modifier.matchParentSize()) {
                val x = (22 * depth - 8).dp.toPx(); val top = -14.dp.toPx(); val end = size.height / 2; val r = 8.dp.toPx()
                drawPath(Path().apply { moveTo(x, top); lineTo(x, end - r); quadraticTo(x, end, x + r, end) }, line, style = Stroke(2.dp.toPx()))
            }
            Row(Modifier.fillMaxWidth().heightIn(min = 62.dp).padding(start = (22 * depth).dp).semantics(mergeDescendants = true) { }, verticalAlignment = Alignment.CenterVertically) {
                val type = if (level.folder) FileType.Folder else fileType(item.name, false)
                Sign(Glyph.of(type), 26.dp, typeColor(type))
                Column(Modifier.weight(1f).padding(horizontal = 12.dp)) { Text(level.name, fontWeight = FontWeight.SemiBold, style = MaterialTheme.typography.bodyLarge); Soft(level.note) }
                Faces(level.marks, model.person, 34.dp)
            }
        }
    }
    Spacer(Modifier.height(14.dp)); Rule()
    if (access.members != null) Person(Mark(access.members, access.members), "Everyone in ${access.members}", "Members", model.person) { Soft("This belongs to the space ${access.members}.") }
    else Person(Mark("", "You", true), "You", "Owner", model.person) { Soft("It is in your files.") }
    for (person in access.others) Person(Mark(person.id, person.name), person.name, roleLabel(person.role), model.person) {
        for (way in person.ways) {
            Soft(way.why)
            TextButton({ stop(person, way) }, Modifier.offset(x = (-12).dp).heightIn(min = 48.dp), enabled = model.working.isEmpty(), colors = ButtonDefaults.textButtonColors(contentColor = MaterialTheme.colorScheme.error), contentPadding = PaddingValues(horizontal = 12.dp)) {
                Text(way.stop, fontWeight = FontWeight.SemiBold)
            }
        }
    }
    Row(Modifier.fillMaxWidth().padding(vertical = 14.dp)) {
        Sign(Glyph.lock, 20.dp, MaterialTheme.colorScheme.onSurfaceVariant); Spacer(Modifier.width(12.dp))
        Soft((if (access.link) "There is an open link: whoever has it can open this." else "There is no open link.") + " The person who runs this server can reach the files stored on it.", Modifier.weight(1f))
    }
    GoreeExpressiveButton("Share with someone", share, Modifier.fillMaxWidth())
}
@Composable private fun Person(mark: Mark, name: String, role: String, me: String, content: @Composable ColumnScope.() -> Unit) {
    Row(Modifier.fillMaxWidth().padding(top = 14.dp, bottom = 12.dp)) {
        Face(mark, me, 42.dp)
        Column(Modifier.weight(1f).padding(start = 14.dp)) {
            Row(Modifier.fillMaxWidth(), Arrangement.spacedBy(8.dp)) { Text(name, Modifier.weight(1f).alignByBaseline(), fontWeight = FontWeight.SemiBold, style = MaterialTheme.typography.bodyLarge); Soft(role, Modifier.alignByBaseline()) }
            content()
        }
    }
    Rule()
}
