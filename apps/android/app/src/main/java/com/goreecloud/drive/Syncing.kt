// SPDX-License-Identifier: Apache-2.0
package com.goreecloud.drive

import android.text.format.DateUtils
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import com.goreecloud.ui.material3.GoreeExpressiveBottomSheet
import com.goreecloud.ui.material3.GoreeExpressiveSwitch
import com.goreecloud.ui.material3.GoreeSettingsAction

// The badges that say where a file is, and the page that shows what is on its way. ------------------

/** label: read aloud where no text says the same. */
@Composable internal fun BadgeSign(badge: Badge, size: Dp = 18.dp, label: String? = null) {
    val scheme = MaterialTheme.colorScheme; val night = dark()
    if (badge.moving) {
        val track = scheme.primaryContainer; val ink = scheme.primary
        Box(Modifier.size(size).then(if (label != null) Modifier.semantics { contentDescription = label } else Modifier), Alignment.Center) {
            Canvas(Modifier.matchParentSize()) {
                val line = this.size.minDimension * .117f; val inset = androidx.compose.ui.geometry.Offset(line / 2, line / 2); val area = Size(this.size.width - line, this.size.height - line)
                drawArc(track, 0f, 360f, false, inset, area, style = Stroke(line)); drawArc(ink, -90f, 360f * badge.part.coerceIn(.04f, 1f), false, inset, area, style = Stroke(line, cap = StrokeCap.Round))
            }
            Sign(when (badge.state) { State.Down -> Glyph.arrowDown; State.Up -> Glyph.arrowUp; else -> Glyph.syncing }, size * .56f, ink)
        }
        return
    }
    val (glyph, ink) = when (badge.state) {
        State.Phone -> Glyph.phone to if (night) Color(0xFF7FD6A0) else Color(0xFF1F7A45)
        State.Wait -> Glyph.waiting to if (night) Color(0xFFF0B65C) else Color(0xFF8A5600)
        State.Stop -> Glyph.paused to scheme.onSurfaceVariant
        State.Bad -> Glyph.warning to scheme.error
        else -> Glyph.cloud to scheme.onSurfaceVariant
    }
    Sign(glyph, size, ink, label)
}
/** On a picture. */
@Composable internal fun BadgePuck(badge: Badge, modifier: Modifier = Modifier, size: Dp = 30.dp) = Box(modifier.size(size).background(MaterialTheme.colorScheme.surface, CircleShape), Alignment.Center) { BadgeSign(badge, size * .66f, badge.label) }
/** The second line of a file: how it is doing, and what else is worth knowing. */
@Composable internal fun StateLine(badge: Badge, note: String) = Row(verticalAlignment = Alignment.CenterVertically) {
    BadgeSign(badge, 17.dp)
    Text(badge.label + if (note.isEmpty()) "" else "  ·  $note", Modifier.padding(start = 6.dp), style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant, maxLines = 1, overflow = TextOverflow.Ellipsis)
}
private fun files(n: Int) = if (n == 1) "1 file" else "$n files"
/** For the menu: what matters most. */
internal fun syncNote(flow: Flow): String { val u = flow.under(); return when {
    u.bad > 0 -> if (u.bad == 1) "1 needs you" else "${u.bad} need you"
    u.moving > 0 -> files(u.files) + if (u.files == 1) " is on its way" else " are on their way"
    u.waiting > 0 -> if (u.waiting == 1) "1 waits" else "${u.waiting} wait"
    flow.kept.isNotEmpty() -> "Everything is up to date"
    else -> "Files on this phone, and uploads"
} }
/** On Home, only while something is under way. */
@Composable internal fun LiveCard(model: DriveModel) {
    val u = model.flow.under(); if (u.moving == 0) return
    val scheme = MaterialTheme.colorScheme
    Row(Modifier.padding(start = 20.dp, end = 20.dp, top = 20.dp).fillMaxWidth().clip(RoundedCornerShape(20.dp)).background(quietFill()).clickable(role = Role.Button) { model.also(Tab.Syncing) }.testTag("live").padding(horizontal = 16.dp, vertical = 13.dp), verticalAlignment = Alignment.CenterVertically) {
        BadgeSign(Badge(State.Sync, if (u.total > 0) u.done.toFloat() / u.total else 0f), 32.dp)
        Column(Modifier.weight(1f).padding(horizontal = 14.dp)) {
            Text(files(u.files) + if (u.files == 1) " is on its way" else " are on their way", fontWeight = FontWeight.SemiBold)
            Text((if (u.total > 0) "${formatSize(u.done)} of ${formatSize(u.total)}, " else "") + if (model.flow.net == Net.Metered) "mobile data" else "Wi-Fi", color = scheme.onSurfaceVariant, style = MaterialTheme.typography.bodyMedium)
        }
        Sign(Glyph.next, 18.dp, scheme.onSurfaceVariant)
    }
}

/** What is wrong with one of them, and what can be done. */
private class Trouble(val title: String, val why: String, val again: () -> Unit, val off: String, val away: () -> Unit)

@Composable internal fun SyncingPage(model: DriveModel, bottom: Dp, change: () -> Unit) {
    val flow = model.flow; val scheme = MaterialTheme.colorScheme
    var trouble by remember { mutableStateOf<Trouble?>(null) }
    val moving = flow.kept.filter { it.mark.state != State.Phone }; val sent = flow.transfers.filter { it.open || it.failed }
    val u = flow.under(); val stopped = moving.all { it.paused } && sent.none { it.open && !it.paused }
    Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).testTag("syncing").padding(bottom = bottom + 24.dp), horizontalAlignment = Alignment.CenterHorizontally) {
        Column(Modifier.widthIn(max = 600.dp)) {
            Row(Modifier.fillMaxWidth().height(60.dp).padding(horizontal = 6.dp), verticalAlignment = Alignment.CenterVertically) {
                IconButton({ model.back() }) { Sign(Glyph.back, label = "Back") }
                Spacer(Modifier.weight(1f))
                if (moving.any { it.mark.state != State.Bad } || sent.any { it.open }) TextButton({ flow.pauseAll(!stopped) }) { Text(if (stopped) "Go on with all" else "Pause all", fontWeight = FontWeight.SemiBold) }
            }
            Text("Syncing", Modifier.padding(horizontal = 20.dp).semantics { heading() }, style = MaterialTheme.typography.headlineMedium, fontWeight = FontWeight.Bold)
            val parts = listOfNotNull(u.moving.takeIf { it > 0 }?.let { "$it on ${if (it == 1) "its" else "their"} way" }, u.waiting.takeIf { it > 0 }?.let { if (it == 1) "1 waits" else "$it wait" }, u.bad.takeIf { it > 0 }?.let { if (it == 1) "1 needs you" else "$it need you" })
            Text(if (parts.isNotEmpty()) parts.joinToString(", ") + "." else if (flow.net == Net.None) "No connection." else if (flow.checkedAt > 0) "Everything is up to date. Last looked " + (System.currentTimeMillis().let { now -> if (now - flow.checkedAt < 60_000) "just now" else DateUtils.getRelativeTimeSpanString(flow.checkedAt, now, DateUtils.MINUTE_IN_MILLIS).toString().replaceFirstChar { it.lowercase() } }) + "." else "Everything is up to date.",
                Modifier.padding(horizontal = 20.dp, vertical = 4.dp).semantics { liveRegion = LiveRegionMode.Polite }, color = scheme.onSurfaceVariant)
            for (t in sent) key(t) {
                val b = t.mark; val verb = if (t.up) "Uploading" else "Saving"
                Going(t.name, { FileIcon(fileType(t.name, false), 40.dp) }, if (b.moving && b.total > 0) "$verb, ${formatSize(b.done)} of ${formatSize(b.total)}" else if (b.moving) "$verb…" else if (b.state == State.Wait || b.state == State.Bad) b.why else b.label, b,
                    { trouble = Trouble(t.name, t.result, { flow.tryAgain(t) }, "Take it off this list") { flow.cancel(t) } }, { t.paused = it }, null, { flow.cancel(t) })
            }
            for (k in moving) key(k.item.id) {
                val b = k.mark; val folder = k.item.kind == Kind.Folder
                val text = when {
                    b.moving && folder -> if (b.files == 0 || b.total == 0L) "Looking what is in it" else "${b.state.label}, ${b.filesDone} of ${files(b.files)}"
                    b.moving -> "${b.state.label}, ${formatSize(b.done)} of ${formatSize(b.total)}"
                    b.state == State.Wait || b.state == State.Bad -> b.why
                    else -> b.label
                }
                Going(k.item.name, { if (folder) FolderIcon(model.looks[k.item.id] ?: FolderLook.NONE, 44.dp, name = k.item.name) else FileIcon(fileType(k.item.name, false), 40.dp) }, text, b,
                    { trouble = Trouble(k.item.name, b.why, { flow.tryAgain(k.item.id) }, if (b.why == Keep.GONE) "Take it off this list" else "Online only") { flow.remove(listOf(k.item.id)) } }, { flow.pause(k.item.id, it) }, if (b.why == "Waiting for Wi-Fi") ({ flow.anyway(k.item.id) }) else null)
            }
            KeptCard(model, change)
        }
    }
    trouble?.let { t -> GoreeExpressiveBottomSheet(t.title, "Close", { trouble = null }) {
        Text(t.why, Modifier.padding(bottom = 12.dp), color = scheme.onSurfaceVariant)
        GoreeSettingsAction("Try again", { trouble = null; t.again() }, icon = { Sign(Glyph.sync) })
        GoreeSettingsAction(t.off, { trouble = null; t.away() }, icon = { Sign(if (t.off == "Online only") Glyph.cloud else Glyph.close) }, description = if (t.off == "Online only") "It stays in Drive." else null)
        Spacer(Modifier.height(12.dp).navigationBarsPadding())
    } }
}
/** One line: pause, go on, use mobile data, or see what is wrong. */
@Composable private fun Going(name: String, icon: @Composable () -> Unit, text: String, b: Badge, trouble: () -> Unit, pause: (Boolean) -> Unit, anyway: (() -> Unit)?, cancel: (() -> Unit)? = null) =
    Row(Modifier.fillMaxWidth().then(if (b.state == State.Bad) Modifier.clickable(onClickLabel = "See what can be done", onClick = trouble) else Modifier).heightIn(min = 76.dp).padding(start = 20.dp, end = 6.dp, top = 8.dp, bottom = 8.dp), verticalAlignment = Alignment.CenterVertically) {
        Box(Modifier.width(46.dp), Alignment.Center) { icon() }
        Column(Modifier.weight(1f).padding(horizontal = 14.dp)) {
            Text(name, fontWeight = FontWeight.SemiBold, maxLines = 1, overflow = TextOverflow.MiddleEllipsis)
            Row(verticalAlignment = Alignment.CenterVertically) { if (!b.moving) { BadgeSign(b, 17.dp); Spacer(Modifier.width(6.dp)) }; Text(text, color = MaterialTheme.colorScheme.onSurfaceVariant, style = MaterialTheme.typography.bodyMedium, maxLines = 3, overflow = TextOverflow.Ellipsis) }
            if (b.moving || b.state == State.Stop && b.part > 0) LinearProgressIndicator({ b.part.coerceIn(0f, 1f) }, Modifier.fillMaxWidth().padding(top = 7.dp).height(6.dp), drawStopIndicator = {})
        }
        when {
            b.state == State.Bad -> Act(Glyph.next, "See what can be done for $name", trouble)
            b.state == State.Stop -> Act(Glyph.goOn, "Go on with $name") { pause(false) }
            anyway != null -> Act(Glyph.goOn, "Use mobile data for $name", anyway)
            else -> Act(Glyph.pause, "Pause $name") { pause(true) }
        }
        if (cancel != null && b.state != State.Bad) Act(Glyph.close, "Cancel $name", cancel)
    }
@Composable private fun Act(glyph: ImageVector, label: String, act: () -> Unit) = IconButton(act) { Sign(glyph, 22.dp, label = label) }

@Composable private fun KeptCard(model: DriveModel, change: () -> Unit) {
    val kept = model.flow.kept; val scheme = MaterialTheme.colorScheme
    Column(Modifier.padding(start = 18.dp, end = 18.dp, top = 18.dp).fillMaxWidth().clip(RoundedCornerShape(24.dp)).background(quietFill()).padding(start = 18.dp, end = 10.dp, top = 8.dp, bottom = 18.dp)) {
        Row(Modifier.heightIn(min = 48.dp), verticalAlignment = Alignment.CenterVertically) {
            Text("Kept on this phone", Modifier.weight(1f).semantics { heading() }, style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.Bold)
            TextButton(change) { Text(if (kept.isEmpty()) "Settings" else "Change", fontWeight = FontWeight.SemiBold) }
        }
        if (kept.isEmpty()) Text("Nothing yet. Choose “Keep offline” in the menu of a file or folder. Then it opens without a connection and stays up to date.", Modifier.padding(end = 8.dp), color = scheme.onSurfaceVariant)
        else {
            val folders = kept.count { it.item.kind == Kind.Folder }; val single = kept.size - folders
            Text(listOfNotNull(folders.takeIf { it > 0 }?.let { if (it == 1) "1 folder" else "$it folders" }, single.takeIf { it > 0 }?.let(::files)).joinToString(" and ") + ", " + formatSize(kept.sumOf { it.bytes }), color = scheme.onSurfaceVariant)
            Row(Modifier.padding(top = 12.dp).horizontalScroll(rememberScrollState()), Arrangement.spacedBy(12.dp), Alignment.CenterVertically) {
                for (k in kept.take(12)) if (k.item.kind == Kind.Folder) FolderIcon(model.looks[k.item.id] ?: FolderLook.NONE, 54.dp, name = k.item.name) else FileIcon(fileType(k.item.name, false), 46.dp)
            }
        }
    }
}
@Composable internal fun KeptSheet(model: DriveModel, close: () -> Unit) = GoreeExpressiveBottomSheet("Kept on this phone", "Close", close) {
    val flow = model.flow; val scheme = MaterialTheme.colorScheme
    var all by remember { mutableStateOf(false) }
    Column(Modifier.verticalScroll(rememberScrollState())) {
        GoreeExpressiveSwitch("Only on Wi-Fi", flow.wifiOnly, { flow.onlyWiFi(it) })
        Text(if (flow.wifiOnly) "Mobile data is not used for files that are kept." else "Mobile data is used too. This can cost money.", Modifier.padding(bottom = 8.dp), color = scheme.onSurfaceVariant, style = MaterialTheme.typography.bodyMedium)
        for (k in flow.kept) key(k.item.id) { Row(Modifier.fillMaxWidth().heightIn(min = 66.dp), verticalAlignment = Alignment.CenterVertically) {
            Box(Modifier.width(46.dp), Alignment.Center) { if (k.item.kind == Kind.Folder) FolderIcon(model.looks[k.item.id] ?: FolderLook.NONE, 42.dp, name = k.item.name) else FileIcon(fileType(k.item.name, false), 38.dp) }
            Column(Modifier.weight(1f).padding(horizontal = 14.dp)) { Text(k.item.name, fontWeight = FontWeight.Medium, maxLines = 1, overflow = TextOverflow.MiddleEllipsis); StateLine(k.mark, if (k.bytes > 0) formatSize(k.bytes) else "") }
            IconButton({ flow.remove(listOf(k.item.id)) }) { Sign(Glyph.close, 22.dp, label = "Take ${k.item.name} off this phone") }
        } }
        if (flow.kept.isNotEmpty()) GoreeSettingsAction("Take everything off this phone", { all = true }, icon = { Sign(Glyph.cloud) }, description = "It stays in Drive.")
        Spacer(Modifier.height(12.dp).navigationBarsPadding())
    }
    if (all) Confirm("Take everything off this phone?", "The files stay in Drive. They then only open with a connection.", "Take off", { all = false }, danger = false) { all = false; flow.remove(flow.kept.map { it.item.id }) }
}
